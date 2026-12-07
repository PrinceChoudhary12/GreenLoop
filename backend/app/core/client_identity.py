"""Resolve rate-limit identities across a configured proxy boundary."""

from ipaddress import IPv4Address, IPv4Network, IPv6Address, IPv6Network, ip_address
from typing import Sequence


def parse_ip(value: str) -> IPv4Address | IPv6Address | None:
    if "%" in value:
        return None
    try:
        address = ip_address(value.strip())
    except ValueError:
        return None
    if isinstance(address, IPv6Address) and address.ipv4_mapped is not None:
        return address.ipv4_mapped
    return address


def resolve_client_ip(
    peer_host: str,
    forwarded_for: Sequence[str],
    trusted_proxies: Sequence[IPv4Network | IPv6Network],
) -> str:
    """Walk from the observed peer to the nearest untrusted hop."""
    peer = parse_ip(peer_host)
    if peer is None:
        return "unknown"
    if not any(peer in network for network in trusted_proxies):
        return str(peer)

    chain = ",".join(forwarded_for)
    if not chain or len(chain) > 1024 or chain.count(",") >= 16:
        return str(peer)
    for value in reversed(chain.split(",")):
        hop = parse_ip(value)
        if hop is None:
            return str(peer)
        if not any(hop in network for network in trusted_proxies):
            return str(hop)
    return str(peer)
