import { useState, type FormEvent } from "react";
import { useMutation } from "@tanstack/react-query";
import { api, ApiError, endpoints } from "../lib/api";
import { Button, CenteredCard, ErrorText, Input } from "../components/ui";

export function LoginPage({ onSignIn }: { onSignIn: (key: string) => void }) {
  const [key, setKey] = useState("");

  const verify = useMutation({
    mutationFn: (candidate: string) => api(endpoints.serverID, { key: candidate }),
    onSuccess: (_, candidate) => onSignIn(candidate),
  });

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (key) verify.mutate(key);
  };

  return (
    <CenteredCard title="Sign in to Cription Router">
      <form onSubmit={submit} className="space-y-3">
        <Input
          type="password"
          autoComplete="current-password"
          placeholder="Management password"
          value={key}
          onChange={(e) => setKey(e.target.value)}
          autoFocus
          required
        />
        {verify.isError && <ErrorText>{describeError(verify.error)}</ErrorText>}
        <Button type="submit" className="w-full" disabled={verify.isPending || !key}>
          {verify.isPending ? "Checking…" : "Sign in"}
        </Button>
      </form>
    </CenteredCard>
  );
}

function describeError(error: Error): string {
  if (error instanceof ApiError) {
    if (error.status === 401) return "That password isn't correct.";
    if (error.status === 403) return error.message; // remote disabled or temporarily banned
  }
  return error.message;
}
