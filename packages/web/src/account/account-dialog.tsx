import { render } from "@solidjs/web";
import { createSignal, flush, Show } from "solid-js";
import { checkLoginForm, checkRegisterForm, type AccountField } from "@42tris/protocol/client";
import { Button } from "../ui/button";
import { TextField } from "../ui/text-field";
import { fieldMessage, problemMessage, type AccountMode } from "./account-messages";
import type { AccountState } from "./account-state";

export interface AccountDialogProps {
  account: AccountState;
  // Closes the native dialog; main.ts also lets the game go on.
  close: () => void;
}

export interface MountedAccountDialog {
  // Empty fields and the log in form, each time the dialog opens: a password never waits in the page.
  reset(): void;
  dispose(): void;
}

// The content of <dialog id="account-dialog">. The dialog element and its opening belong to main.ts,
// like Settings; this owns what is inside.
export function mountAccountDialog(dialog: HTMLDialogElement, props: AccountDialogProps): MountedAccountDialog {
  const [mode, setMode] = createSignal<AccountMode>("login");
  const [email, setEmail] = createSignal("");
  const [username, setUsername] = createSignal("");
  const [password, setPassword] = createSignal("");
  const [errors, setErrors] = createSignal<Partial<Record<AccountField, string>>>({});
  const [formError, setFormError] = createSignal("");
  const [pending, setPending] = createSignal(false);
  const inputs: Partial<Record<AccountField, HTMLInputElement>> = {};
  // Bumped when the dialog resets: an answer for a form that was closed meanwhile must not touch the new one.
  let attempt = 0;

  const edit = (field: AccountField, set: (value: string) => void) => (value: string) => {
    set(value);
    if (errors()[field]) setErrors(({ [field]: _, ...rest }) => rest);
  };

  function switchMode() {
    setMode(mode() === "login" ? "register" : "login");
    setErrors({});
    setFormError("");
    inputs.email?.focus();
  }

  async function submit(event: SubmitEvent) {
    event.preventDefault();
    if (pending()) return;
    const current = mode();
    const credentials = { email: email().trim(), password: password() };
    const body = current === "login" ? credentials : { ...credentials, username: username() };
    // The server's own rules, before any request (commit 1). The server checks again anyway.
    const check = current === "login" ? checkLoginForm(body) : checkRegisterForm(body);
    setFormError("");
    if (!check.valid) {
      setErrors(Object.fromEntries(check.fields.map(field => [field, fieldMessage(field, current)])));
      if (check.fields[0]) inputs[check.fields[0]]?.focus();
      else setFormError(problemMessage({ code: "UNEXPECTED" }, current).text);
      return;
    }
    setErrors({});
    setPending(true);
    const sent = attempt;
    const problem = current === "login"
      ? await props.account.login(credentials)
      : await props.account.register({ ...credentials, username: username() });
    if (sent !== attempt) return;
    setPending(false);
    if (!problem) {
      props.close();
      return;
    }
    const shown = problemMessage(problem, current);
    if (shown.field) {
      setErrors({ [shown.field]: shown.text });
      inputs[shown.field]?.focus();
    } else setFormError(shown.text);
  }

  const dispose = render(() => <>
    <h1 id="account-title" class="u-mt-0">{mode() === "login" ? "Sign in" : "Create account"}</h1>
    <form class="u-grid u-gap-[16px]" novalidate aria-busy={pending() ? "true" : undefined} onSubmit={event => { void submit(event); }}>
      {/* Logging in is by email, so the email is the "username" password managers save with the password.
          The username here is a public name, a nickname to them. */}
      <TextField name="email" label="Email" type="email" autocomplete="username" value={email()}
        onChange={edit("email", setEmail)} error={errors().email} ref={input => { inputs.email = input; }} />
      <Show when={mode() === "register"}>
        <TextField name="username" label="Username" type="text" autocomplete="nickname" value={username()}
          description="3 to 20 characters: letters A-Z, digits, _ or -." onChange={edit("username", setUsername)} error={errors().username}
          ref={input => { inputs.username = input; }} />
      </Show>
      <TextField name="password" label="Password" type="password" value={password()}
        autocomplete={mode() === "login" ? "current-password" : "new-password"}
        description={mode() === "register" ? "8 to 128 characters." : undefined}
        onChange={edit("password", setPassword)} error={errors().password} ref={input => { inputs.password = input; }} />
      <Show when={formError()}>
        <p role="alert" class="u-m-0 u-text-ui-danger">{formError()}</p>
      </Show>
      <div class="u-card-actions">
        <Button type="submit" appearance="primary" disabled={pending()}>
          {mode() === "login" ? "Sign in" : "Create account"}
        </Button>
        <Button onClick={props.close}>Cancel</Button>
      </div>
      <p class="u-m-0 u-flex u-flex-wrap u-items-center u-gap-[8px] u-text-ui-muted">
        {mode() === "login" ? "New to 42tris?" : "Already have an account?"}
        {/* An answer belongs to the form that sent it, so the mode waits for it like the submit button. */}
        <Button disabled={pending()} onClick={switchMode}>{mode() === "login" ? "Create an account" : "Sign in instead"}</Button>
      </p>
    </form>
  </>, dialog);

  return {
    reset() {
      attempt++;
      setMode("login");
      setEmail("");
      setUsername("");
      setPassword("");
      setErrors({});
      setFormError("");
      setPending(false);
      // Apply it now, not on the next microtask: the dialog may open right after and must not show the old form.
      flush();
    },
    dispose,
  };
}
