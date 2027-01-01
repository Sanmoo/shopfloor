/** Does it with each item, in order, with two at the same time. The answers come in the order that they end. */
export async function twoAtATime<Item, Answer>(
  items: readonly Item[],
  work: (item: Item) => Promise<Answer>,
): Promise<Answer[]> {
  const waiting = items.values();
  const answers: Answer[] = [];
  async function workInTurn() {
    for (const item of waiting) answers.push(await work(item));
  }
  await Promise.all([workInTurn(), workInTurn()]);
  return answers;
}
