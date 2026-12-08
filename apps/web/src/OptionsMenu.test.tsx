import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { anyMenuOpen, MenuItem, OptionsMenu } from "./OptionsMenu.tsx";

afterEach(cleanup);

// An options menu held open, within a part of the page hidden or not.
function Held({ hidden }: { hidden: boolean }) {
  return (
    <div hidden={hidden}>
      <OptionsMenu label="Options" open={true} setOpen={() => {}}>
        <MenuItem onChoose={() => {}}>Item</MenuItem>
      </OptionsMenu>
    </div>
  );
}

describe("anyMenuOpen", () => {
  it("counts a menu open where it shows, and not one in a hidden part of the page", () => {
    const rendered = render(<Held hidden={true} />);
    expect(anyMenuOpen()).toBe(false);
    rendered.rerender(<Held hidden={false} />);
    expect(anyMenuOpen()).toBe(true);
  });
});
