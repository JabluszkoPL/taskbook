import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { Modal } from "./Modal";

function Harness({ onRowClick }: { onRowClick: () => void }) {
  const [open, setOpen] = useState(false);
  return (
    <div
      className="bulk-bar"
      style={{ transform: "translateX(-50%)" }}
      onClick={onRowClick}
    >
      <button type="button" onClick={() => setOpen(true)}>
        Open
      </button>
      <Modal open={open} onClose={() => setOpen(false)} title="Pick">
        <input aria-label="First" />
        <button type="button">Last</button>
      </Modal>
    </div>
  );
}

describe("Modal", () => {
  it("renders in <body>, outside a transformed parent, and keeps clicks inside", async () => {
    const user = userEvent.setup();
    const onRowClick = vi.fn();
    render(<Harness onRowClick={onRowClick} />);
    await user.click(screen.getByRole("button", { name: "Open" }));
    onRowClick.mockClear();
    const dialog = screen.getByRole("dialog", { name: "Pick" });
    expect(dialog.parentElement!.parentElement).toBe(document.body);
    await user.click(screen.getByRole("button", { name: "Last" }));
    expect(onRowClick).not.toHaveBeenCalled();
  });

  it("traps Tab and returns focus to the opener", async () => {
    const user = userEvent.setup();
    render(<Harness onRowClick={() => {}} />);
    const opener = screen.getByRole("button", { name: "Open" });
    await user.click(opener);
    expect(screen.getByLabelText("First")).toHaveFocus();
    await user.tab(); // Last
    await user.tab(); // Close dialog
    expect(screen.getByRole("button", { name: "Close dialog" })).toHaveFocus();
    await user.tab(); // wraps
    expect(screen.getByLabelText("First")).toHaveFocus();
    await user.tab({ shift: true });
    expect(screen.getByRole("button", { name: "Close dialog" })).toHaveFocus();
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(opener).toHaveFocus();
  });
});
