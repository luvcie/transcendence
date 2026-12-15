import { render } from "@solidjs/web";
import { createSignal, Show } from "solid-js";
import { Button } from "../ui/button";
import { problemMessage } from "./account-messages";
import type { AccountState } from "./account-state";

export interface AccountMenuProps {
  account: AccountState;
  // Opens the account dialog (main.ts closes the menu and lets the game wait).
  signIn: () => void;
  // After logging out: main.ts closes the menu and puts the focus back on it.
  signedOut: () => void;
}

// The header's account menu. The <details> element and its Escape handling stay in main.ts; this owns the
// name in its <summary> and what is inside its panel.
export function mountAccountMenu(hosts: { label: HTMLElement; panel: HTMLElement }, props: AccountMenuProps) {
  const [user, setUser] = createSignal(props.account.user);
  const [message, setMessage] = createSignal("");
  const [pending, setPending] = createSignal(false);
  const unsubscribe = props.account.subscribe(next => {
    setUser(next);
    setMessage("");
  });

  async function logout() {
    setPending(true);
    setMessage("");
    const problem = await props.account.logout();
    setPending(false);
    if (!problem) props.signedOut();
    else setMessage(`Couldn't log out. ${problemMessage(problem, "login").text}`);
  }

  // The page's HTML says "Guest" until this runs; from here Solid owns these two nodes.
  hosts.label.textContent = "";
  hosts.panel.textContent = "";
  const disposeLabel = render(() => <>{user()?.username ?? "Guest"}</>, hosts.label);
  const disposePanel = render(() => <Show when={user()} fallback={<Button onClick={props.signIn}>Sign in</Button>}>
    <span id="account-planned" class="planned-status">Planned</span>
    <Button disabled aria-describedby="account-planned">Profile</Button>
    <Button disabled={pending()} onClick={() => { void logout(); }}>Log out</Button>
    <Show when={message()}>
      <p role="status" class="u-m-0 u-max-w-[220px] u-text-ui-danger u-text-[13px]">{message()}</p>
    </Show>
  </Show>, hosts.panel);

  return () => {
    unsubscribe();
    disposeLabel();
    disposePanel();
  };
}
