/** A `config.yaml` that this Release accepts, only with what is required. */
export const example = `version: 1
definition:
  repository: acme/factory-definition
  branch: main
  apply: explicit
githubApp:
  id: 123456
  privateKey: github-app.pem
sandboxProviders:
  - name: main
    type: lizard
    capacity: 1
    key: lizard-key
    project: prj_123
`;

/** Also with what is optional. */
export const complete = `${example}    region: us-east-1
    size: small
pollingSeconds: 60
piRetries: 5
simultaneousDelegations: 4
timeZone: America/Sao_Paulo
`;

/** The example with one change. */
export function changed(from: string, to: string): string {
  if (!example.includes(from)) throw new Error(`the example does not have ${from}`);
  return example.replace(from, () => to);
}

/** The example with something more at the end. */
export const added = (text: string) => `${example}${text}\n`;
