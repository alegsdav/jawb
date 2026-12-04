import type { Item } from "./types";

export const isInlineItem = (it: Item) => !it.bullets.length && !it.dates && !it.location;
