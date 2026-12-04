import http from 'node:http';
import path from 'node:path';
import dotenv from 'dotenv';
import express from 'express';
import type { Request, Response } from 'express';
import { createServer as createViteServer } from 'vite';
import { WebSocket, WebSocketServer } from 'ws';
import {
  canViewerSeeUser,
  createNexoraApp,
  initializeAppRuntime,
  isSystemOwner,
  parseCookies,
  SESSION_COOKIE,
  verifySessionToken,
  type RealtimeHooks,
} from './server/app.ts';
import {
  enrichRental,
  flushDatabaseWrites,
  getStorageMode,
  isDoubleYieldActive,
  loadDatabase,
  saveDatabase,
  syncRentalMultiplier,
  type DatabaseState,
  type StoredInvestor,
} from './server/store.ts';
import type { UserRole } from './src/types.ts';

dotenv.config();
dotenv.config({ path: '.env.local', override: false });

const rawPort = Number(process.env.PORT);
const nginxPort = Number(process.env.NGINX_PORT);
const defaultAppPort = Number(process.env.DEFAULT_APP_PORT || 3000);
const PORT =
  process.env.DEFAULT_APP_PORT || (Number.isFinite(nginxPort) && rawPort === nginxPort)
    ? defaultAppPort
    : Number.isFinite(rawPort) && rawPort > 0
      ? rawPort
      : 3000;

interface WsClientMeta {
  ws: WebSocket;
  userId?: string;
  role?: UserRole;
}

async function startServer() {
  await initializeAppRuntime();

  const wss = new WebSocketServer({ noServer: true });
  const clients = new Set<WsClientMeta>();

  const realtimeHooks: RealtimeHooks = {
    sendToUser(userId: string, event: Record<string, unknown>) {
      const payload = JSON.stringify(event);
      for (const c of clients) {
        if (c.ws.readyState === WebSocket.OPEN && c.userId === userId) {
          c.ws.send(payload);
        }
      }
    },
    broadcastToStaff(event: Record<string, unknown>) {
      const payload = JSON.stringify(event);
      for (const c of clients) {
        if (
          c.ws.readyState === WebSocket.OPEN &&
          (c.role === 'master_admin' || c.role === 'admin' || c.role === 'moderator')
        ) {
          c.ws.send(payload);
        }
      }
    },
    sendToVisibleStaff(
      db: DatabaseState,
      subjectUser: StoredInvestor | null,
      event: Record<string, unknown>,
      ownerOnly = false
    ) {
      const payload = JSON.stringify(event);
      for (const c of clients) {
        if (c.ws.readyState !== WebSocket.OPEN || !c.userId) continue;
        if (c.role !== 'master_admin' && c.role !== 'admin' && c.role !== 'moderator') {
          continue;
        }
        const staffUser = db.investors.find((u) => u.id === c.userId);
        if (!staffUser) continue;
        if (ownerOnly && !isSystemOwner(staffUser)) continue;
        if (subjectUser && !canViewerSeeUser(staffUser, subjectUser)) continue;
        c.ws.send(payload);
      }
    },
    broadcastAll(event: Record<string, unknown>) {
      const payload = JSON.stringify(event);
      for (const c of clients) {
        if (c.ws.readyState === WebSocket.OPEN) {
          c.ws.send(payload);
        }
      }
    },
    onUserAccessChanged(userId: string, role: UserRole, suspended: boolean) {
      for (const c of clients) {
        if (c.userId === userId) {
          c.role = role;
          if (suspended) {
            c.userId = undefined;
            c.role = undefined;
          }
        }
      }
    },
  };

  const app = createNexoraApp(realtimeHooks);
  const server = http.createServer(app);

  wss.on('connection', (ws, req) => {
    const url = new URL(req.url || '/ws', 'http://localhost');
    const queryToken = url.searchParams.get('token');
    const cookies = parseCookies(req.headers.cookie);
    const token = queryToken || cookies[SESSION_COOKIE] || null;

    const meta: WsClientMeta = { ws };
    if (token) {
      const userId = verifySessionToken(token);
      if (userId) {
        const db = loadDatabase();
        const user = db.investors.find((inv) => inv.id === userId);
        if (user && user.accountStatus === 'active') {
          meta.userId = user.id;
          meta.role = user.role;
        }
      }
    }
    clients.add(meta);

    ws.send(
      JSON.stringify({
        type: 'connected',
        authenticated: Boolean(meta.userId),
        serverTime: new Date().toISOString(),
      })
    );

    ws.on('message', (raw) => {
      try {
        const msg = JSON.parse(raw.toString()) as { type?: string; token?: string };
        if (msg.type === 'auth' && typeof msg.token === 'string') {
          const userId = verifySessionToken(msg.token);
          if (userId) {
            const db = loadDatabase();
            const user = db.investors.find((inv) => inv.id === userId);
            if (user && user.accountStatus === 'active') {
              meta.userId = user.id;
              meta.role = user.role;
            }
          }
        } else if (msg.type === 'logout') {
          meta.userId = undefined;
          meta.role = undefined;
        }
      } catch {
        // Ignore invalid client messages
      }
    });

    ws.on('close', () => {
      clients.delete(meta);
    });
  });

  // Live server heartbeat pushing calculated rental accruals every 5 seconds
  setInterval(() => {
    if (clients.size === 0) return;
    const db = loadDatabase();
    let changed = false;
    for (const inv of db.investors) {
      const shouldBe2x = isDoubleYieldActive(inv);
      const userRentals = db.rentals.filter(
        (r) => r.investorId === inv.id && r.status === 'active'
      );
      for (const r of userRentals) {
        if (!shouldBe2x && r.yieldMultiplier === 2) {
          syncRentalMultiplier(r, 1);
          changed = true;
        }
        const enriched = enrichRental(r);
        if (enriched.daysElapsed >= r.cycleDays && r.status === 'active') {
          r.status = 'completed';
          const robot = db.robots.find((rb) => rb.id === r.robotId);
          if (robot) {
            robot.availableUnits = Math.min(
              robot.totalUnits,
              robot.availableUnits + r.quantity
            );
          }
          changed = true;
        }
      }
    }
    if (changed) {
      saveDatabase(db);
      flushDatabaseWrites().catch(() => {});
    }

    for (const c of clients) {
      if (c.ws.readyState !== WebSocket.OPEN || !c.userId) continue;
      const userRentals = db.rentals
        .filter((r) => r.investorId === c.userId)
        .map(enrichRental);
      if (userRentals.length > 0) {
        c.ws.send(
          JSON.stringify({
            type: 'rentals:tick',
            rentals: userRentals,
            serverTime: new Date().toISOString(),
          })
        );
      }
    }
  }, 5000);

  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: false,
        ws: false,
        watch: null,
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req: Request, res: Response) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  server.on('upgrade', (request, socket, head) => {
    const url = new URL(request.url || '/', 'http://localhost');
    if (url.pathname === '/ws') {
      wss.handleUpgrade(request, socket, head, (ws) => {
        wss.emit('connection', ws, request);
      });
    } else {
      socket.destroy();
    }
  });

  server.listen(PORT, '0.0.0.0', () => {
    const mode = getStorageMode();
    console.log(
      `Nexora AI server & WebSocket engine listening on port ${PORT} [storage=${mode}]`
    );
    if (mode !== 'supabase-postgres') {
      console.warn(
        '[Persistence] Running in container-local mode because SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY are not configured. Accounts reset when the container restarts or scales.'
      );
    }
  });
}

startServer().catch((err) => {
  console.error('Failed to start Nexora AI server:', err);
  process.exit(1);
});
