import "~/index.css";
import { expect, it } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";
import { render } from "../../../test/render";
import { SidebarProvider } from "../ui/sidebar";
import { SidebarChromeFooter } from "./SidebarChrome";

it("keeps Usage accessible with legacy navigation preferences", async () => {
  const key = "bettercode.hiddenNavigationEntries";
  const previous = localStorage.getItem(key);
  localStorage.setItem(key, JSON.stringify(["issues"]));
  try {
    await using screen = await render(
      <SidebarProvider>
        <SidebarChromeFooter isElectron />
      </SidebarProvider>,
    );
    await expect.element(screen.getByRole("button", { name: "Settings" })).toBeVisible();
    expect(screen.getByRole("button", { name: "Pull requests" }).elements()).toHaveLength(0);
    expect(screen.getByRole("button", { name: "Issues" }).elements()).toHaveLength(0);
    await userEvent.click(screen.getByRole("button", { name: "Usage" }));
    expect(screen.router?.state.location.pathname).toBe("/usage");
  } finally {
    if (previous === null) localStorage.removeItem(key);
    else localStorage.setItem(key, previous);
  }
});
