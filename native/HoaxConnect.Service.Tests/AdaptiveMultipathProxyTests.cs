using System.Buffers.Binary;
using System.Net;
using System.Net.Sockets;
using System.Security.Cryptography;
using System.Text;
using HoaxConnect.Service.Core;

namespace HoaxConnect.Service.Tests;

public sealed class AdaptiveMultipathProxyTests
{
    [Fact]
    public async Task ReplicatesOuterWireGuardUdpAndDeliversAuthenticatedDownlinkOnce()
    {
        using var relayA = new UdpClient(new IPEndPoint(IPAddress.Parse("127.0.0.2"), 0));
        using var relayB = new UdpClient(new IPEndPoint(IPAddress.Parse("127.0.0.3"), 0));
        var key = RandomNumberGenerator.GetBytes(32);
        var session = Guid.NewGuid();
        await using var proxy = new AdaptiveMultipathProxy(new MultipathAuthorization(
            session.ToString(), Convert.ToBase64String(key),
            [$"127.0.0.2:{((IPEndPoint)relayA.Client.LocalEndPoint!).Port}",
             $"127.0.0.3:{((IPEndPoint)relayB.Client.LocalEndPoint!).Port}"]));
        proxy.Start();
        using var local = new UdpClient(new IPEndPoint(IPAddress.Loopback, 0));
        var payload = "opaque-wireguard-datagram"u8.ToArray();
        await local.SendAsync(payload, new IPEndPoint(IPAddress.Loopback, proxy.LocalPort));
        var first = await relayA.ReceiveAsync().WaitAsync(TimeSpan.FromSeconds(2));
        var second = await relayB.ReceiveAsync().WaitAsync(TimeSpan.FromSeconds(2));
        Assert.Equal(first.Buffer.AsSpan(24, 8).ToArray(), second.Buffer.AsSpan(24, 8).ToArray());
        Assert.Equal(0, first.Buffer[6]); Assert.Equal(1, second.Buffer[6]);

        var downlink = Downlink(first.Buffer, key);
        await relayA.SendAsync(downlink, first.RemoteEndPoint);
        await relayB.SendAsync(downlink, second.RemoteEndPoint);
        var delivered = await local.ReceiveAsync().WaitAsync(TimeSpan.FromSeconds(2));
        Assert.Equal(payload, delivered.Buffer);
        await Assert.ThrowsAsync<TimeoutException>(async () =>
            await local.ReceiveAsync().AsTask().WaitAsync(TimeSpan.FromMilliseconds(150)));
    }

    private static byte[] Downlink(byte[] uplink, byte[] key)
    {
        var length = BinaryPrimitives.ReadUInt16BigEndian(uplink.AsSpan(32, 2));
        var authenticated = uplink.AsSpan(0, 34 + length).ToArray(); authenticated[5] = 1;
        using var hmac = new HMACSHA256(key);
        var tag = hmac.ComputeHash([.. Encoding.ASCII.GetBytes("hoaxconnect-multipath-v1\0"), .. authenticated]);
        return [.. authenticated, .. tag.AsSpan(0, 16)];
    }
}
