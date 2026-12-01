using System.Net;
using System.Text.Json;
using HoaxConnect.Service.Core;
using HoaxConnect.Service.Security;

namespace HoaxConnect.Service.Platform.Windows;

public static class SingBoxConfigBuilder
{
    private static readonly JsonSerializerOptions Options = new() { WriteIndented = true };

    public static string Build(ConnectRequest request, TunnelIdentity identity, int? multipathPort)
    {
        if (request.Authorizations.Count is < 1 or > 5)
            throw new InvalidDataException("One to five entry paths are required.");
        if (request.Multipath is null && request.Authorizations.Count != 1)
            throw new InvalidDataException("Direct mode requires exactly one entry path.");
        if (request.Authorizations.Any(item => item.DnsServers.Count == 0))
            throw new InvalidDataException("At least one VPN DNS server is required.");
        foreach (var authorization in request.Authorizations) ParseEndpoint(authorization.Endpoint);
        var endpointTags = new[] { "wg-multipath" };
        var endpoints = request.Authorizations.Take(1).Select((authorization, index) =>
        {
            var parsed = ParseEndpoint(authorization.Endpoint);
            var host = multipathPort.HasValue ? "127.0.0.1" : parsed.Host;
            var port = multipathPort ?? parsed.Port;
            var assignedAddress = authorization.AssignedAddress.Contains('/')
                ? authorization.AssignedAddress
                : authorization.AssignedAddress + (authorization.AssignedAddress.Contains(':') ? "/128" : "/32");
            return new
            {
                type = "wireguard", tag = endpointTags[0], system = false,
                address = new[] { assignedAddress }, private_key = identity.PrivateKey,
                peers = new object[] { new { address = host, port,
                    public_key = authorization.ServerPublicKey,
                    allowed_ips = new[] { "0.0.0.0/0", "::/0" },
                    persistent_keepalive_interval = 5 } }
            };
        }).ToArray();
        var dnsAddress = request.Authorizations[0].DnsServers[0];
        if (!IPAddress.TryParse(dnsAddress, out _)) throw new InvalidDataException("VPN DNS server is invalid.");
        var dnsServers = new[] { new { type = "udp", tag = "vpn-dns-0", server = dnsAddress,
            server_port = 53, detour = "wg-multipath" } };

        var config = new
        {
            log = new { level = "warn", timestamp = true },
            inbounds = new object[]
            {
                new
                {
                    type = "tun",
                    tag = "tun-in",
                    interface_name = "HoaxConnect",
                    address = new[] { "172.19.0.1/30", "fdfe:dcba:9876::1/126" },
                    mtu = 1400,
                    auto_route = true,
                    strict_route = true,
                    dns_mode = "hijack",
                }
            },
            endpoints,
            dns = new
            {
                servers = dnsServers,
                final = dnsServers[0].tag,
                strategy = "prefer_ipv4",
            },
            outbounds = new object[] {
                new { type = "direct", tag = "direct" },
                new { type = "selector", tag = "multi-entry", outbounds = endpointTags, interrupt_exist_connections = true }
            },
            route = new
            {
                auto_detect_interface = true,
                rules = new object[]
                {
                    new { port = 53, action = "hijack-dns" },
                    new { process_path = request.ApplicationPaths, action = "route", outbound = "multi-entry" },
                },
                final = "direct",
            },
        };
        return JsonSerializer.Serialize(config, Options);
    }

    private static (string Host, int Port) ParseEndpoint(string endpoint)
    {
        if (string.IsNullOrWhiteSpace(endpoint)) throw new InvalidDataException("Endpoint is required.");
        string host;
        string portText;
        if (endpoint.StartsWith('['))
        {
            var close = endpoint.IndexOf(']');
            if (close <= 1 || close + 2 >= endpoint.Length || endpoint[close + 1] != ':') throw new InvalidDataException("Endpoint is invalid.");
            host = endpoint[1..close];
            portText = endpoint[(close + 2)..];
        }
        else
        {
            var separator = endpoint.LastIndexOf(':');
            if (separator <= 0 || separator == endpoint.Length - 1) throw new InvalidDataException("Endpoint is invalid.");
            host = endpoint[..separator];
            portText = endpoint[(separator + 1)..];
            if (host.Contains(':')) throw new InvalidDataException("IPv6 endpoints must use brackets.");
        }
        if (!int.TryParse(portText, out var port) || port is < 1 or > 65535) throw new InvalidDataException("Endpoint port is invalid.");
        if (!IPAddress.TryParse(host, out _) && Uri.CheckHostName(host) == UriHostNameType.Unknown) throw new InvalidDataException("Endpoint host is invalid.");
        return (host, port);
    }
}
