import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import ChoiceChips from "./ChoiceChips";

const options = [{ value: "all", label: "All & packs" }, { value: "1", label: "1" }, { value: "2", label: "2" }, { value: "3", label: "3" }];

describe("choice chips", () => {
  it("shows every choice as a button instead of a native dropdown", () => {
    render(<ChoiceChips label="Episode" options={options} value="1" onChange={() => {}} />);
    const group = screen.getByRole("group", { name: "Episode" });
    expect(screen.queryByRole("combobox")).not.toBeInTheDocument();
    expect(within(group).getAllByRole("button")).toHaveLength(4);
    expect(within(group).getByRole("button", { name: "1" })).toHaveAttribute("aria-pressed", "true");
    // One tab stop for the row: the selected chip.
    expect(within(group).getAllByRole("button").filter((button) => button.tabIndex === 0)).toHaveLength(1);
  });

  it("moves focus with arrows without selecting, so a remote can pass over chips", () => {
    const onChange = vi.fn();
    render(<ChoiceChips label="Episode" options={options} value="1" onChange={onChange} />);
    const current = screen.getByRole("button", { name: "1" });
    current.focus();
    fireEvent.keyDown(current, { key: "ArrowRight" });
    expect(screen.getByRole("button", { name: "2" })).toHaveFocus();
    fireEvent.keyDown(screen.getByRole("button", { name: "2" }), { key: "End" });
    expect(screen.getByRole("button", { name: "3" })).toHaveFocus();
    fireEvent.keyDown(screen.getByRole("button", { name: "3" }), { key: "Home" });
    expect(screen.getByRole("button", { name: "All & packs" })).toHaveFocus();
    expect(onChange).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "3" }));
    expect(onChange).toHaveBeenCalledExactlyOnceWith("3");
    fireEvent.click(screen.getByRole("button", { name: "1" }));
    expect(onChange).toHaveBeenCalledOnce();
  });
});
