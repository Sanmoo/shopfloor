export type View = {
  /** `false`: some context did not answer, or a record is damaged, and its place says so. */
  readonly complete: boolean;
  readonly blocks: readonly Block[];
};
export type Block =
  | {
      readonly kind: "facts";
      readonly heading: string | null;
      readonly items: readonly {
        readonly label: string;
        readonly value: Cell;
        readonly next: readonly string[];
      }[];
    }
  /** `empty`: what to say when there are no rows; null: the block is left out. `next`: what to run or to open, one per line, right below
   *  its row. `main`: the column that a narrow window keeps, after the first one. */
  | {
      readonly kind: "table";
      readonly heading: string | null;
      readonly columns: readonly string[];
      readonly main?: string | undefined;
      readonly rows: readonly {
        readonly cells: readonly Cell[];
        readonly next: readonly string[];
      }[];
      readonly empty: string | null;
    }
  /** Text of an agent, of a third party or of a program, or lines to copy. Shown as it is. */
  | { readonly kind: "text"; readonly heading: string | null; readonly text: string }
  | {
      readonly kind: "note";
      readonly tone: "plain" | "warn" | "bad";
      readonly text: string;
    };
/** `link`: a URL. */
export type Cell = { readonly text: string; readonly link: string | null };
export type Listed = { readonly kind: "read"; readonly view: View };
/** Only a view that names an object may answer `unknown`. `text` says what does not exist, ready to be shown. */
export type Shown = Listed | { readonly kind: "unknown"; readonly text: string };
