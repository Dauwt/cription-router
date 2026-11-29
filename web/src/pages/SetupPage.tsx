import { useState, type FormEvent } from "react";
import { useMutation } from "@tanstack/react-query";
import { api, endpoints, type SetupStatus } from "../lib/api";
import { Button, ErrorText, Input } from "../components/ui";
import { AuthFrame } from "../components/AuthFrame";

/** First run: no management password exists yet, so the user creates one here (localhost only). */
export function SetupPage({ onDone }: { onDone: (password: string) => void }) {
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const mismatch = confirm.length > 0 && password !== confirm;

  const create = useMutation({
    mutationFn: (pw: string) => api<SetupStatus>(endpoints.setup, { method: "POST", body: { password: pw }, anonymous: true }),
    onSuccess: (_, pw) => onDone(pw),
  });

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (password.length >= 8 && password === confirm) create.mutate(password);
  };

  return (
    <AuthFrame title={<>Welcome to <i>Cription</i></>}>
      <p className="text-sm text-muted">
        Create a management password. You'll use it to open this dashboard; it's stored hashed in{" "}
        <code>config.yaml</code>.
      </p>
      <form onSubmit={submit} className="space-y-3">
        <Input
          type="password"
          autoComplete="new-password"
          placeholder="Password (at least 8 characters)"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          minLength={8}
          maxLength={72}
          required
          autoFocus
        />
        <Input
          type="password"
          autoComplete="new-password"
          placeholder="Confirm password"
          value={confirm}
          onChange={(e) => setConfirm(e.target.value)}
          required
        />
        {mismatch && <ErrorText>Passwords don't match.</ErrorText>}
        {create.isError && <ErrorText>{create.error.message}</ErrorText>}
        <Button type="submit" className="w-full" disabled={create.isPending || password.length < 8 || password !== confirm}>
          {create.isPending ? "Saving…" : "Create password"}
        </Button>
      </form>
    </AuthFrame>
  );
}
