type Where = "localStorage" | "sessionStorage";

/** Small things this browser remembers. Some browsers refuse, and then nothing is remembered. */
export function recall(name: string, where: Where = "localStorage"): string | null {
  try {
    return window[where].getItem(name);
  } catch {
    return null;
  }
}

export function forgetItem(name: string, where: Where = "localStorage") {
  try {
    window[where].removeItem(name);
  } catch {
    // Nothing was kept, or the browser refuses.
  }
}

export function remember(name: string, value: string, where: Where = "localStorage") {
  try {
    window[where].setItem(name, value);
  } catch {
    // The visit still works until the tab closes.
  }
}
