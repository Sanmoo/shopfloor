/** The defects of the work loop of this module: the fields of `Failure`, of `shared/work-loop`. */
export type AdministrationFailure = {
  readonly object: string;
  readonly operation: string;
  readonly times: number;
  readonly firstAt: string;
  readonly nextAt: string;
  readonly message: string;
  readonly exhausted: boolean;
};
export type AdministrationFailures = {
  list(): Promise<{ readonly kind: "read"; readonly failures: readonly AdministrationFailure[] }>;
};
