// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import {
  CLOUD,
  isPrivateLanHost,
  joinTargetFrom,
  loadServerChoice,
  parseServerInput,
  sameServer,
  saveServerChoice,
  serverConfigFor,
} from "./server-address";

afterEach(() => localStorage.clear());

describe("isPrivateLanHost", () => {
  it.each(["192.168.1.20", "10.0.0.5", "172.16.0.1", "172.31.255.254", "127.0.0.1", "gaming-pc.local", "box.lan", "pc.home.arpa"])(
    "accepts %s",
    (host) => expect(isPrivateLanHost(host)).toBe(true),
  );

  // Cleartext to any of these would send the room over the open internet unencrypted.
  it.each(["8.8.8.8", "172.32.0.1", "172.15.0.1", "192.169.0.1", "hubbub.sirbepy.dev", "example.com", "256.1.1.1", "local", "evil.local.example.com"])(
    "refuses %s",
    (host) => expect(isPrivateLanHost(host)).toBe(false),
  );
});

describe("parseServerInput", () => {
  it("reads a bare IP, the host's full address, or a .local name as that LAN host", () => {
    expect(parseServerInput("192.168.1.20")).toEqual({ kind: "lan", host: "192.168.1.20" });
    expect(parseServerInput("  http://192.168.1.20:7780/?room=ABCD ")).toEqual({ kind: "lan", host: "192.168.1.20" });
    expect(parseServerInput("Gaming-PC.local")).toEqual({ kind: "lan", host: "gaming-pc.local" });
  });

  it("reads the cloud by name or by address", () => {
    expect(parseServerInput("cloud")).toEqual(CLOUD);
    expect(parseServerInput("https://hubbub.sirbepy.dev/?room=ABCD")).toEqual(CLOUD);
  });

  it("refuses public hosts and garbage rather than guessing", () => {
    expect(parseServerInput("8.8.8.8")).toBeNull();
    expect(parseServerInput("https://evil.example.com")).toBeNull();
    expect(parseServerInput("")).toBeNull();
    expect(parseServerInput("not a host")).toBeNull();
  });
});

describe("serverConfigFor", () => {
  it("puts the cloud on TLS and its own games origin", () => {
    expect(serverConfigFor(CLOUD)).toEqual({ serverUrl: "wss://hubbub.sirbepy.dev", sandboxUrl: "https://hubbub-games.sirbepy.dev" });
  });

  it("puts a LAN host on the desktop host's fixed relay and sandbox ports", () => {
    expect(serverConfigFor({ kind: "lan", host: "192.168.1.20" })).toEqual({
      serverUrl: "ws://192.168.1.20:7787",
      sandboxUrl: "http://192.168.1.20:5176",
    });
  });
});

describe("joinTargetFrom", () => {
  it("names the cloud for the cloud TV's QR", () => {
    expect(joinTargetFrom("https://hubbub.sirbepy.dev/?room=ABCD")).toEqual({ code: "ABCD", server: CLOUD });
  });

  it("names the LAN host for a desktop host's QR", () => {
    expect(joinTargetFrom("http://192.168.1.20:7780/?room=wxyz")).toEqual({ code: "WXYZ", server: { kind: "lan", host: "192.168.1.20" } });
  });

  it("names no server for a bare code or an unknown public host", () => {
    expect(joinTargetFrom("ABCD")).toEqual({ code: "ABCD", server: null });
    expect(joinTargetFrom("https://example.com/?room=ABCD")).toEqual({ code: "ABCD", server: null });
  });

  it("is null when there is no room code", () => {
    expect(joinTargetFrom("https://hubbub.sirbepy.dev/")).toBeNull();
  });
});

describe("saved server choice", () => {
  it("defaults to the cloud", () => {
    expect(loadServerChoice()).toEqual(CLOUD);
  });

  it("remembers a LAN host", () => {
    saveServerChoice({ kind: "lan", host: "10.0.0.7" });
    expect(loadServerChoice()).toEqual({ kind: "lan", host: "10.0.0.7" });
  });

  it("falls back to the cloud for a tampered or unreadable entry", () => {
    localStorage.setItem("hubbub:server", JSON.stringify({ kind: "lan", host: "8.8.8.8" }));
    expect(loadServerChoice()).toEqual(CLOUD);
    localStorage.setItem("hubbub:server", "{not json");
    expect(loadServerChoice()).toEqual(CLOUD);
  });

  it("compares choices by host", () => {
    expect(sameServer(CLOUD, CLOUD)).toBe(true);
    expect(sameServer({ kind: "lan", host: "10.0.0.7" }, { kind: "lan", host: "10.0.0.8" })).toBe(false);
    expect(sameServer(CLOUD, { kind: "lan", host: "10.0.0.7" })).toBe(false);
  });
});
