import { networkInterfaces, type NetworkInterfaceInfo } from "node:os";

// Windows lists Hyper-V, WSL, Docker, VPN and VM host-only adapters alongside the real one, in no
// promised order, and a phone on the Wi-Fi can reach none of them. "Local Area Connection* N" is
// the Windows Mobile Hotspot / Wi-Fi Direct adapter: it serves its own clients, not the home LAN.
const VIRTUAL_ADAPTER = /vEthernet|WSL|Docker|VirtualBox|VMware|Hyper-V|vboxnet|virbr|Loopback|TAP|Tailscale|ZeroTier|Local Area Connection\*/i;
// Windows Internet Connection Sharing (the hotspot) hands out 192.168.137.0/24; the adapter name
// is localized, so the range backs up the name.
const ICS_RANGE = /^192\.168\.137\./;

/** Higher is likelier to be the address phones on the same Wi-Fi can reach. */
function privateRangeScore(address: string): number {
  const [a, b] = address.split(".").map(Number);
  if (a === 192 && b === 168) return 3;
  if (a === 10) return 2;
  if (a === 172 && b >= 16 && b <= 31) return 1;
  return 0;
}

/** The IPv4 address phones should use to reach this machine: a real adapter before a virtual
 * one, then a home-router range before others, never link-local 169.254 (a DHCP failure, which
 * nothing can reach); 127.0.0.1 if nothing else exists. `override` (HUBBUB_LAN_IP) wins outright,
 * for a machine whose ranking still guesses wrong. */
export function getLanIp(
  ifaces: NodeJS.Dict<NetworkInterfaceInfo[]> = networkInterfaces(),
  override: string | undefined = process.env.HUBBUB_LAN_IP,
): string {
  if (override) return override;
  let best: { address: string; score: number } | null = null;
  for (const [name, list] of Object.entries(ifaces)) {
    for (const info of list ?? []) {
      if (info.family !== "IPv4" || info.internal || info.address.startsWith("169.254.")) continue;
      const real = !VIRTUAL_ADAPTER.test(name) && !ICS_RANGE.test(info.address);
      const score = (real ? 10 : 0) + privateRangeScore(info.address);
      if (!best || score > best.score) best = { address: info.address, score };
    }
  }
  return best?.address ?? "127.0.0.1";
}
