import { showInstant } from "@factory/shared/display-time";
import { quoted } from "./parts.ts";

/** `cycle`: 1, of `w1`. `readAt`: when the request was read. `label`: the one that admitted it. */
export type Claim = {
  readonly cycle: number;
  readonly unit: string;
  readonly readAt: string;
  readonly label: string;
};

export const claimText = ({ cycle, readAt, label }: Claim): string => `**Trabalho w${cycle}**

A Factory assumiu este Ticket.

- O pedido foi lido em ${showInstant(readAt, "UTC")}. O que for escrito ou editado depois disso não entra.
- Para mudar o pedido: cancele, corrija o Ticket e ponha a label ${quoted(label)} de novo.
- Para cancelar: retire a label ${quoted(label)} ou feche o Ticket.`;
