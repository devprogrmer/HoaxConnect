using System.Buffers.Binary;
using System.Net;
using System.Net.Sockets;
using System.Security.Cryptography;
using System.Text;

namespace HoaxConnect.Service.Core;

public sealed class AdaptiveMultipathProxy : IAsyncDisposable
{
    private readonly UdpClient _socket = new(new IPEndPoint(IPAddress.Loopback, 0));
    private readonly byte[] _sessionId;
    private readonly byte[] _key;
    private readonly IPEndPoint[] _relays;
    private readonly CancellationTokenSource _stop = new();
    private readonly ReplayWindow _downlink = new();
    private IPEndPoint? _localPeer;
    private ulong _sequence;
    private readonly long[] _lastReplyTicks = new long[5];
    private int _activePath;
    private long _startedTicks = Environment.TickCount64;
    private Task? _loop;
    public int LocalPort => ((IPEndPoint)_socket.Client.LocalEndPoint!).Port;

    public AdaptiveMultipathProxy(MultipathAuthorization authorization)
    {
        _sessionId = Convert.FromHexString(authorization.SessionId.Replace("-", ""));
        _key = Convert.FromBase64String(authorization.Key);
        if (_sessionId.Length != 16 || _key.Length != 32) throw new InvalidDataException("Invalid multipath session material.");
        _relays = authorization.Relays.Select(ParseEndpoint).Distinct().ToArray();
        if (_relays.Length is < 2 or > 5) throw new InvalidDataException("Two to five relays are required.");
    }

    public void Start() => _loop ??= RunAsync(_stop.Token);

    private async Task RunAsync(CancellationToken cancellationToken)
    {
        while (!cancellationToken.IsCancellationRequested)
        {
            UdpReceiveResult received;
            try { received = await _socket.ReceiveAsync(cancellationToken); }
            catch (OperationCanceledException) { break; }
            if (received.RemoteEndPoint.Address.Equals(IPAddress.Loopback))
            {
                _localPeer = received.RemoteEndPoint;
                var sequence = _sequence++;
                var activeFresh = Environment.TickCount64 - Volatile.Read(ref _lastReplyTicks[_activePath]) < 250;
                var warm = Environment.TickCount64 - _startedTicks < 1_000;
                var pathCount = warm || !activeFresh ? Math.Min(2, _relays.Length) : 1;
                for (var offset = 0; offset < pathCount; offset++)
                {
                    var index = offset == 0 ? _activePath : (_activePath + 1) % _relays.Length;
                    await _socket.SendAsync(Encode(received.Buffer, false, sequence, (byte)index), _relays[index], cancellationToken);
                }
                continue;
            }
            var frame = Decode(received.Buffer, true, _downlink);
            if (frame is not null)
            {
                var path = Math.Min(frame.Value.PathId, (byte)(_relays.Length - 1));
                Volatile.Write(ref _lastReplyTicks[path], Environment.TickCount64);
                if (Environment.TickCount64 - Volatile.Read(ref _lastReplyTicks[_activePath]) >= 250) _activePath = path;
                if (_localPeer is not null) await _socket.SendAsync(frame.Value.Payload, _localPeer, cancellationToken);
            }
        }
    }

    private byte[] Encode(byte[] payload, bool downlink, ulong sequence, byte pathId)
    {
        var authenticated = new byte[34 + payload.Length];
        Encoding.ASCII.GetBytes("HCMP").CopyTo(authenticated, 0); authenticated[4] = 1;
        authenticated[5] = downlink ? (byte)1 : (byte)0;
        authenticated[6] = pathId;
        _sessionId.CopyTo(authenticated, 8);
        BinaryPrimitives.WriteUInt64BigEndian(authenticated.AsSpan(24, 8), sequence);
        BinaryPrimitives.WriteUInt16BigEndian(authenticated.AsSpan(32, 2), checked((ushort)payload.Length));
        payload.CopyTo(authenticated, 34);
        using var hmac = new HMACSHA256(_key);
        var tag = hmac.ComputeHash([.. Encoding.ASCII.GetBytes("hoaxconnect-multipath-v1\0"), .. authenticated]);
        return [.. authenticated, .. tag.AsSpan(0, 16)];
    }

    private (byte[] Payload, byte PathId)? Decode(byte[] packet, bool downlink, ReplayWindow replay)
    {
        if (packet.Length < 50 || !packet.AsSpan(0, 4).SequenceEqual("HCMP"u8) || packet[4] != 1 || packet[5] != (downlink ? 1 : 0) ||
            !packet.AsSpan(8, 16).SequenceEqual(_sessionId)) return null;
        var length = BinaryPrimitives.ReadUInt16BigEndian(packet.AsSpan(32, 2));
        if (packet.Length != 50 + length) return null;
        using var hmac = new HMACSHA256(_key);
        var expected = hmac.ComputeHash([.. Encoding.ASCII.GetBytes("hoaxconnect-multipath-v1\0"), .. packet.AsSpan(0, 34 + length)]);
        if (!CryptographicOperations.FixedTimeEquals(expected.AsSpan(0, 16), packet.AsSpan(34 + length, 16))) return null;
        var sequence = BinaryPrimitives.ReadUInt64BigEndian(packet.AsSpan(24, 8));
        if (!replay.Accept(sequence)) return null;
        return (packet.AsSpan(34, length).ToArray(), packet[6]);
    }

    private static IPEndPoint ParseEndpoint(string value)
    {
        var index = value.LastIndexOf(':');
        if (index < 1 || !int.TryParse(value[(index + 1)..], out var port)) throw new InvalidDataException("Invalid relay endpoint.");
        if (!IPAddress.TryParse(value[..index], out var address)) throw new InvalidDataException("Relay endpoints must use IP addresses.");
        return new IPEndPoint(address, port);
    }

    public async ValueTask DisposeAsync()
    {
        _stop.Cancel(); _socket.Dispose();
        if (_loop is not null) try { await _loop; } catch (ObjectDisposedException) { }
        _stop.Dispose();
    }

    private sealed class ReplayWindow
    {
        private ulong _highest; private bool _initialized; private readonly ulong[] _bits = new ulong[4];
        public bool Accept(ulong sequence)
        {
            if (!_initialized) { _initialized = true; _highest = sequence; _bits[0] = 1; return true; }
            if (sequence > _highest) { var shift = sequence - _highest; Shift(shift); _highest = sequence; _bits[0] |= 1; return true; }
            var behind = _highest - sequence; if (behind >= 256) return false;
            var slot = (int)(behind / 64); var bit = 1UL << (int)(behind % 64);
            if ((_bits[slot] & bit) != 0) return false; _bits[slot] |= bit; return true;
        }
        private void Shift(ulong amount)
        {
            if (amount >= 256) { Array.Clear(_bits); return; }
            var words = (int)(amount / 64); var bits = (int)(amount % 64);
            var next = new ulong[4];
            for (var i = 3; i >= 0; i--) { var source = i - words; if (source < 0) continue;
                next[i] |= _bits[source] << bits; if (bits > 0 && source > 0) next[i] |= _bits[source - 1] >> (64 - bits); }
            Array.Copy(next, _bits, 4);
        }
    }
}
