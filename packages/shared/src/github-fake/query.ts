import { schema as official } from "@octokit/graphql-schema";
import {
  buildClientSchema,
  defaultFieldResolver,
  execute,
  getOperationAST,
  getVariableValues,
  GraphQLError,
  Kind,
  parse,
  validate,
  valueFromASTUntyped,
  type DocumentNode,
  type FieldNode,
  type GraphQLFieldResolver,
  type IntrospectionQuery,
  type OperationDefinitionNode,
  type SelectionSetNode,
} from "graphql";

type Variables = Record<string, unknown>;
export type Query = {
  readonly document: DocumentNode;
  readonly variables: Variables;
  readonly isMutation: boolean;
  /** In points. */
  readonly cost: number;
};

const schema = buildClientSchema(official.json as IntrospectionQuery);
const ofConnection = new Set(["nodes", "edges", "pageInfo", "totalCount"]);

/** What the author of the test reads: each message, with the piece of the query it is about. */
function broken(errors: readonly GraphQLError[]): Error {
  const texts = errors.map(
    (error) => String(error) + (error.path ? `\nIn the answer: ${error.path.join(".")}` : ""),
  );
  return new Error(texts.join("\n\n"));
}

/** The cost, and what GitHub would refuse although the schema allows it. */
function measure(
  document: DocumentNode,
  operation: OperationDefinitionNode,
  variables: Variables,
): { cost: number; errors: GraphQLError[] } {
  const errors: GraphQLError[] = [];
  const refuse = (nodes: FieldNode | OperationDefinitionNode, message: string) =>
    errors.push(new GraphQLError(message, { nodes }));

  /** The direct fields of a selection, with the ones that come from a fragment. */
  const fieldsOf = (selectionSet: SelectionSetNode | undefined): FieldNode[] =>
    (selectionSet?.selections ?? []).flatMap((one) => {
      if (one.kind === Kind.FIELD) return [one];
      if (one.kind === Kind.INLINE_FRAGMENT) return fieldsOf(one.selectionSet);
      const { name } = one;
      return document.definitions.flatMap((other) =>
        other.kind === Kind.FRAGMENT_DEFINITION && other.name.value === name.value
          ? fieldsOf(other.selectionSet)
          : [],
      );
    });

  const valueOf = (field: FieldNode, name: string): unknown => {
    const argument = field.arguments?.find((one) => one.name.value === name);
    return argument && valueFromASTUntyped(argument.value, variables);
  };

  /** How many nodes the connection brings, or nothing if the field is not one. */
  function pageOf(field: FieldNode): number | undefined {
    const name = field.name.value;
    const children = fieldsOf(field.selectionSet).map((child) => child.name.value);
    const sizes = [valueOf(field, "first"), valueOf(field, "last")].filter(
      (size) => typeof size === "number",
    );
    for (const size of sizes)
      if (size < 1 || size > 100)
        refuse(field, `The connection "${name}" asks for ${size}: it must be from 1 to 100.`);
    if (sizes.length > 0) return sizes[0];
    if (!children.some((child) => ofConnection.has(child))) return undefined;
    if (children.some((child) => child !== "totalCount"))
      refuse(field, `The connection "${name}" has neither "first" nor "last".`);
    return 0;
  }

  let nodes = 0;
  /** How many requests GitHub counts for a selection that `times` objects have. */
  function requestsOf(selectionSet: SelectionSetNode | undefined, times: number, isRoot = false) {
    let requests = 0;
    for (const field of fieldsOf(selectionSet)) {
      let page: number | undefined;
      if (isRoot && field.name.value === "nodes") {
        page = [valueOf(field, "ids")].flat().length;
        requests += page;
        if (page > 100) refuse(field, `"nodes" asks for ${page} ids: it must be at most 100.`);
      } else {
        page = pageOf(field);
        if (page !== undefined) requests += times;
        nodes += times * (page ?? 0);
      }
      requests += requestsOf(field.selectionSet, times * (page ?? 1));
    }
    return requests;
  }

  const requests = requestsOf(operation.selectionSet, 1, true);
  if (nodes > 500_000)
    refuse(operation, `The query asks for ${nodes} nodes: it must be at most 500000.`);
  // Under another name, `github` would not find it, and would count 1.
  const find = (selectionSet: SelectionSetNode | undefined, name: string) =>
    fieldsOf(selectionSet).find((field) => field.name.value === name && !field.alias);
  const rateLimit = find(operation.selectionSet, "rateLimit");
  if (operation.operation === "query" && !find(rateLimit?.selectionSet, "cost"))
    refuse(operation, "The query does not ask for `rateLimit { cost }`.");
  return { cost: Math.max(1, Math.round(requests / 100)), errors };
}

/** Throws if the query breaks a rule. */
export function readQuery(body: { query: string; variables?: Variables }): Query {
  const document = parse(body.query);
  const invalid = validate(schema, document);
  if (invalid.length > 0) throw broken(invalid);
  const operation = getOperationAST(document);
  if (!operation) throw new Error("The text must have one operation, and only one.");
  const { variableDefinitions = [] } = operation;
  const read = getVariableValues(schema, variableDefinitions, body.variables ?? {});
  if (read.errors) throw broken(read.errors);
  const { cost, errors } = measure(document, operation, read.coerced);
  if (errors.length > 0) throw broken(errors);
  const isMutation = operation.operation === "mutation";
  return { document, variables: body.variables ?? {}, isMutation, cost };
}

/** What the world has. A page larger than the query asks for would hide that nobody reads the next. */
const resolve: GraphQLFieldResolver<unknown, unknown> = async (source, args, context, info) => {
  const value: unknown = await defaultFieldResolver(source, args, context, info);
  const { nodes, edges } = Object(value) as { nodes?: unknown[] | null; edges?: unknown[] | null };
  const size = Math.max(nodes?.length ?? 0, edges?.length ?? 0);
  // Not a number if the field is not a connection, and nothing is larger than that.
  const asked = Number(args["first"] ?? args["last"]);
  if (size > asked)
    throw new Error(`The world has ${size} in "${info.fieldName}": the query asks for ${asked}.`);
  return value;
};

/** Throws if the world does, or if one of its objects does not have a field the schema demands. */
export async function runQuery(
  { document, variables }: Query,
  world: object,
  rateLimit: object,
): Promise<{ data: unknown }> {
  const { data, errors } = await execute({
    schema,
    document,
    rootValue: world,
    variableValues: variables,
    fieldResolver: (source, args, context, info) =>
      info.path.prev === undefined && info.fieldName === "rateLimit"
        ? rateLimit
        : resolve(source, args, context, info),
  });
  if (errors) throw broken(errors);
  return { data };
}
