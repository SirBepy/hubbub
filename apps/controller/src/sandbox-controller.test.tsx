// @vitest-environment jsdom
// A tap inside a game's frame never reaches the controller page's own activity listener, so the
// frame reports it over the bridge and this component turns that report into the relay's activity beat.
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render } from "@testing-library/react";

const frame = vi.hoisted(() => ({ props: null as null | { onMessage: (msg: unknown) => void } }));

vi.mock("@hubbub/sandbox/react", () => ({
  SandboxFrame: (props: { onMessage: (msg: unknown) => void }) => {
    frame.props = props;
    return null;
  },
}));

afterEach(() => {
  cleanup();
  frame.props = null;
});

async function mount(isHost = false) {
  const { SandboxController } = await import("./sandbox-controller");
  const transport = { send: vi.fn() };
  render(
    <SandboxController
      gameId="g"
      state={{}}
      playerId="p1"
      players={[]}
      transport={transport as never}
      isHost={isHost}
      onResult={vi.fn()}
      onFailure={vi.fn()}
    />,
  );
  return { transport, fromFrame: (msg: unknown) => frame.props!.onMessage(msg) };
}

describe("SandboxController", () => {
  it("turns a tap the frame reports into one activity send from this phone", async () => {
    const { transport, fromFrame } = await mount();
    fromFrame({ t: "touched" });
    expect(transport.send).toHaveBeenCalledExactlyOnceWith({ t: "activity" });
  });

  it("still forwards only what it forwarded before: actions, and platform actions from the host", async () => {
    const { transport, fromFrame } = await mount(false);
    fromFrame({ t: "action", action: { n: 1 } });
    fromFrame({ t: "platform", action: "rematch" });
    fromFrame({ t: "ready" });
    expect(transport.send.mock.calls).toEqual([[{ t: "action", payload: { n: 1 } }]]);
  });
});
