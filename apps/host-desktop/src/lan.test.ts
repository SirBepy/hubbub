import { describe, it, expect } from "vitest";
import { getLanIp } from "./lan.js";

describe("getLanIp", () => {
  it("returns the first non-internal IPv4 address", () => {
    const ip = getLanIp({
      lo: [{ family: "IPv4", internal: true, address: "127.0.0.1" } as any],
      eth0: [{ family: "IPv4", internal: false, address: "192.168.1.42" } as any],
    });
    expect(ip).toBe("192.168.1.42");
  });

  it("skips IPv6 and returns the IPv4 address", () => {
    const ip = getLanIp({
      eth0: [
        { family: "IPv6", internal: false, address: "fe80::1" } as any,
        { family: "IPv4", internal: false, address: "10.0.0.5" } as any,
      ],
    });
    expect(ip).toBe("10.0.0.5");
  });

  it("falls back to 127.0.0.1 when no external IPv4 exists", () => {
    const ip = getLanIp({
      lo: [{ family: "IPv4", internal: true, address: "127.0.0.1" } as any],
    });
    expect(ip).toBe("127.0.0.1");
  });

  const v4 = (address: string) => ({ family: "IPv4", internal: false, address }) as any;

  it("prefers a Wi-Fi 192.168 address over a virtual adapter listed before it", () => {
    const ip = getLanIp({
      "vEthernet (WSL (Hyper-V firewall))": [v4("172.24.160.1")],
      "Wi-Fi": [v4("192.168.1.23")],
    });
    expect(ip).toBe("192.168.1.23");
  });

  it("prefers a real 172.16/12 network over a virtual adapter's 192.168 address", () => {
    const ip = getLanIp({
      "VirtualBox Host-Only Network": [v4("192.168.56.1")],
      Ethernet: [v4("172.20.4.9")],
    });
    expect(ip).toBe("172.20.4.9");
  });

  it("prefers real Wi-Fi over a Mobile Hotspot adapter, in either listing order", () => {
    const hotspot = [v4("192.168.137.1")];
    const wifi = [v4("192.168.1.23")];
    expect(getLanIp({ "Local Area Connection* 10": hotspot, "Wi-Fi": wifi })).toBe("192.168.1.23");
    expect(getLanIp({ "Wi-Fi": wifi, "Local Area Connection* 10": hotspot })).toBe("192.168.1.23");
  });

  it("treats the 192.168.137.0/24 hotspot range as virtual even under a localized adapter name", () => {
    const hotspot = [v4("192.168.137.1")];
    const wifi = [v4("192.168.1.23")];
    expect(getLanIp({ "Conexion de area local* 2": hotspot, Wi: wifi })).toBe("192.168.1.23");
    expect(getLanIp({ Wi: wifi, "Conexion de area local* 2": hotspot })).toBe("192.168.1.23");
  });

  it("never picks a 169.254 link-local address while any other address exists", () => {
    const ip = getLanIp({ Ethernet: [v4("169.254.10.2")], "vEthernet (Default Switch)": [v4("172.29.0.1")] });
    expect(ip).toBe("172.29.0.1");
  });

  it("falls back to 127.0.0.1 when only link-local addresses exist", () => {
    expect(getLanIp({ Ethernet: [v4("169.254.10.2")] })).toBe("127.0.0.1");
  });

  it("uses an explicit override when one is given", () => {
    expect(getLanIp({ "Wi-Fi": [v4("192.168.1.23")] }, "10.1.2.3")).toBe("10.1.2.3");
  });
});
