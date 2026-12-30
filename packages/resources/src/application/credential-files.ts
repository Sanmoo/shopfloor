export type CredentialFiles = {
  /** The key of a provider, read now. null: the file is missing, or is not only of the Factory. */
  key(reference: string): Promise<string | null>;
  /** Where a file or a folder is. null: it is missing, or is not only of the Factory. Nothing inside is read. */
  pathOf(reference: string): Promise<string | null>;
};
