import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { EraseAll } from "./EraseAll";

afterEach(cleanup);

const button = (name: string) => screen.getByRole("button", { name });

test("one tap only asks; Keep it keeps everything and hands the focus back", () => {
  const onErase = vi.fn();
  render(<EraseAll onErase={onErase} />);
  fireEvent.click(button("Erase all of it"));
  expect(onErase).not.toHaveBeenCalled();
  expect(document.activeElement).toBe(button("Keep it"));
  fireEvent.click(button("Keep it"));
  expect(onErase).not.toHaveBeenCalled();
  expect(document.activeElement).toBe(button("Erase all of it"));
});

test("the second tap, on Yes, erases once", () => {
  const onErase = vi.fn();
  render(<EraseAll onErase={onErase} />);
  fireEvent.click(button("Erase all of it"));
  fireEvent.click(button("Yes, erase it"));
  expect(onErase).toHaveBeenCalledTimes(1);
});
