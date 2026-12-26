export function refusalRate(refused: number, asked: number): number {
  return asked === 0 ? 0 : refused / asked;
}
