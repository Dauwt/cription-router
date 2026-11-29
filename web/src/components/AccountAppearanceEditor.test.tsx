import { afterEach, expect, it, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  api,
  endpoints,
  type Credential,
  type CredentialList,
} from "../lib/api";
import { queryKeys } from "../lib/queries";
import { AccountAppearanceEditor } from "./AccountAppearanceEditor";
import { ToastProvider } from "./ui";

vi.mock("../lib/api", async (original) => ({
  ...(await original<typeof import("../lib/api")>()),
  api: vi.fn(),
}));
afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});
const appearance = {
  icon: "claude-logo",
  accent: "blue",
  background: "clay",
  foreground: "peach",
};
const account: Credential = {
  id: "a",
  name: "a.json",
  provider: "claude",
  nickname: "Personal",
  disabled: false,
  unavailable: false,
  appearance,
};
function setup() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  client.setQueryData<CredentialList>(queryKeys.credentials, {
    observed_at: "now",
    files: [account],
  });
  const onDone = vi.fn();
  render(
    <QueryClientProvider client={client}>
      <ToastProvider>
        <AccountAppearanceEditor
          account={account}
          accounts={[account]}
          onDone={onDone}
        />
      </ToastProvider>
    </QueryClientProvider>,
  );
  return { client, onDone };
}
it("previews locally, then saves preset IDs and updates the shared account cache", async () => {
  vi.mocked(api)
    .mockResolvedValueOnce({ status: "ok" })
    .mockResolvedValueOnce({
      observed_at: "now",
      files: [
        {
          ...account,
          appearance: { ...appearance, icon: "orbit", accent: "rose" },
        },
      ],
    });
  const { client, onDone } = setup();
  fireEvent.click(screen.getByRole("button", { name: "Orbit" }));
  fireEvent.click(
    within(screen.getByRole("group", { name: "Account accent" })).getByRole(
      "button",
      { name: "Rose" },
    ),
  );
  expect(
    client.getQueryData<CredentialList>(queryKeys.credentials)?.files[0]
      ?.appearance,
  ).toEqual(appearance);
  expect(api).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Save appearance" }));
  await waitFor(() => expect(onDone).toHaveBeenCalledOnce());
  expect(api).toHaveBeenCalledWith(expect.any(String), {
    method: "PATCH",
    body: {
      name: "a.json",
      appearance: { ...appearance, icon: "orbit", accent: "rose" },
    },
  });
  expect(
    client.getQueryData<CredentialList>(queryKeys.credentials)?.files[0]
      ?.appearance?.accent,
  ).toBe("rose");
  client.clear();
});
it("retains a failed draft, shows the error, and allows retry", async () => {
  vi.mocked(api)
    .mockRejectedValueOnce(new Error("Connection lost"))
    .mockResolvedValueOnce({ status: "ok" })
    .mockResolvedValueOnce({
      observed_at: "now",
      files: [{ ...account, appearance: { ...appearance, icon: "leaf" } }],
    });
  const { client, onDone } = setup();
  fireEvent.click(screen.getByRole("button", { name: "Leaf" }));
  fireEvent.click(screen.getByRole("button", { name: "Save appearance" }));
  expect(
    await screen.findByText(/Couldn't save appearance: Connection lost/),
  ).toBeInTheDocument();
  expect(onDone).not.toHaveBeenCalled();
  expect(screen.getByRole("button", { name: "Leaf" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  expect(
    client.getQueryData<CredentialList>(queryKeys.credentials)?.files[0]
      ?.appearance,
  ).toEqual(appearance);
  fireEvent.click(screen.getByRole("button", { name: "Save appearance" }));
  await waitFor(() => expect(onDone).toHaveBeenCalledOnce());
  client.clear();
});
it("resets via null only when saved, and cancels without a request", async () => {
  vi.mocked(api)
    .mockResolvedValueOnce({ status: "ok" })
    .mockResolvedValueOnce({
      observed_at: "now",
      files: [{ ...account, appearance: undefined }],
    });
  const { client, onDone } = setup();
  fireEvent.click(screen.getByRole("button", { name: "Reset to default" }));
  expect(api).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
  expect(onDone).toHaveBeenCalledOnce();
  expect(api).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Save appearance" }));
  await waitFor(() =>
    expect(api).toHaveBeenCalledWith(expect.any(String), {
      method: "PATCH",
      body: { name: "a.json", appearance: null },
    }),
  );
  client.clear();
});

it("does not claim success when an older backend omits the saved appearance", async () => {
  vi.mocked(api)
    .mockResolvedValueOnce({ status: "ok" })
    .mockResolvedValueOnce({
      observed_at: "now",
      files: [{ ...account, appearance: undefined }],
    });
  const { client, onDone } = setup();
  fireEvent.click(screen.getByRole("button", { name: "Orbit" }));
  fireEvent.click(screen.getByRole("button", { name: "Save appearance" }));
  expect(
    await screen.findByText(/Update or restart the router/),
  ).toBeInTheDocument();
  expect(api).toHaveBeenCalledWith(endpoints.credentials);
  expect(onDone).not.toHaveBeenCalled();
  expect(screen.queryByText("Appearance saved.")).not.toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Orbit" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  expect(
    client.getQueryData<CredentialList>(queryKeys.credentials)?.files[0]
      ?.appearance,
  ).toEqual(appearance);
  client.clear();
});
it("retains the draft when the server returns the old value or the verification read fails", async () => {
  vi.mocked(api)
    .mockResolvedValueOnce({ status: "ok" })
    .mockResolvedValueOnce({ observed_at: "now", files: [account] })
    .mockResolvedValueOnce({ status: "ok" })
    .mockRejectedValueOnce(new Error("Verification unavailable"));
  const { client, onDone } = setup();
  fireEvent.click(screen.getByRole("button", { name: "Leaf" }));
  fireEvent.click(screen.getByRole("button", { name: "Save appearance" }));
  expect(
    await screen.findByText(/did not return the saved appearance/),
  ).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Save appearance" }));
  expect(
    await screen.findByText(/Verification unavailable/),
  ).toBeInTheDocument();
  expect(onDone).not.toHaveBeenCalled();
  expect(
    client.getQueryData<CredentialList>(queryKeys.credentials)?.files[0]
      ?.appearance,
  ).toEqual(appearance);
  client.clear();
});
