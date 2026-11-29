using HoaxConnect.Service.Core;
using HoaxConnect.Service.Protocol;
using Microsoft.Extensions.Hosting;

namespace HoaxConnect.Service;

public sealed class TunnelWorker(TunnelCoordinator coordinator, NamedPipeControlServer server) : BackgroundService
{
    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        try
        {
            await coordinator.InitializeAsync(stoppingToken);
            await server.RunAsync(stoppingToken);
        }
        finally
        {
            // A service stop, Windows shutdown or upgrade must not leave an
            // owned TUN, routing process, DNS rule or firewall policy behind.
            await coordinator.RecoverAsync(CancellationToken.None);
        }
    }
}
