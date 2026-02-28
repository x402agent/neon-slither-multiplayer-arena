/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
*/

import express from 'express';
import { createServer as createViteServer } from 'vite';
import { Server } from 'socket.io';
import { createServer } from 'http';
import { v4 as uuidv4 } from 'uuid';
import ssh2 from 'ssh2';
import { readFileSync, existsSync, writeFileSync } from 'fs';
import { execSync } from 'child_process';
import { io as ioClient } from 'socket.io-client';
import {
  GameState,
  Player,
  Orb,
  WORLD_SIZE,
  BASE_SPEED,
  BOOST_SPEED,
  TICK_RATE,
  MAX_ORBS,
  INITIAL_LENGTH,
  SEGMENT_SPACING,
  TURN_SPEED,
} from './src/shared/types.ts';

const app = express();
const httpServer = createServer(app);
const io = new Server(httpServer, {
  cors: {
    origin: '*',
    methods: ['GET', 'POST'],
    credentials: true,
  },
  transports: ['websocket', 'polling'],
  allowEIO3: true,
});

const PORT = parseInt(process.env.PORT || '3000', 10);

const COLORS = [
  '#9945FF', // solana purple
  '#14F195', // solana green
  '#c77dff', // light purple
  '#00d18c', // deep green
  '#fb40ff', // neon magenta
  '#19fb9b', // bright mint
];

const state: GameState = {
  players: {},
  orbs: {},
  leaderboard: [],
  playerCount: 0,
};

function spawnOrb(x?: number, y?: number, value = 1, color?: string, force = false) {
  if (!force && Object.keys(state.orbs).length >= MAX_ORBS) return;
  const id = uuidv4();
  state.orbs[id] = {
    id,
    x: x ?? (Math.random() - 0.5) * WORLD_SIZE,
    y: y ?? (Math.random() - 0.5) * WORLD_SIZE,
    value,
    color: color ?? COLORS[Math.floor(Math.random() * COLORS.length)],
  };
}

// Initial orbs
for (let i = 0; i < 150; i++) {
  spawnOrb();
}

let snakeCounter = 1;

io.on('connection', (socket) => {
  console.log('Player connected:', socket.id);

  socket.on('join', () => {
    const name = `Snake-${snakeCounter++}`;
    const color = COLORS[Math.floor(Math.random() * COLORS.length)];
    const startX = (Math.random() - 0.5) * (WORLD_SIZE - 20);
    const startY = (Math.random() - 0.5) * (WORLD_SIZE - 20);
    const angle = Math.random() * Math.PI * 2;

    const segments = [];
    for (let i = 0; i < INITIAL_LENGTH; i++) {
      segments.push({
        x: startX - Math.cos(angle) * i * SEGMENT_SPACING,
        y: startY - Math.sin(angle) * i * SEGMENT_SPACING,
      });
    }

    state.players[socket.id] = {
      id: socket.id,
      name,
      color,
      segments,
      score: INITIAL_LENGTH,
      isBoosting: false,
      state: 'alive',
      currentAngle: angle,
      inputs: { left: false, right: false, boost: false },
    };

    socket.emit('init', socket.id);
  });

  socket.on('update_state', (data: { segments: any[], score: number, currentAngle: number, isBoosting: boolean, state: string }) => {
    const player = state.players[socket.id];
    if (player && player.state === 'alive') {
      player.segments = data.segments;
      player.score = data.score;
      player.currentAngle = data.currentAngle;
      player.isBoosting = data.isBoosting;
      
      if (data.state === 'dead') {
        player.state = 'dead';
        // Drop orbs
        player.segments.forEach((seg, i) => {
          if (i % 2 === 0) spawnOrb(seg.x, seg.y, 1, player.color, true);
        });
      }
    }
  });

  socket.on('collect_orb', (orbId: string) => {
    if (state.orbs[orbId]) {
      delete state.orbs[orbId];
    }
  });

  socket.on('disconnect', () => {
    console.log('Player disconnected:', socket.id);
    const player = state.players[socket.id];
    if (player && player.state === 'alive') {
      // Drop orbs
      player.segments.forEach((seg, i) => {
        if (i % 2 === 0) spawnOrb(seg.x, seg.y, 1, player.color, true);
      });
    }
    delete state.players[socket.id];
  });
});

// Game Loop
setInterval(() => {
  // Update players (just for boosting orb drops)
  for (const id in state.players) {
    const player = state.players[id];
    if (player.state === 'alive' && player.isBoosting) {
      if (Math.random() < 0.1 && player.segments.length > 0) {
        const tail = player.segments[player.segments.length - 1];
        spawnOrb(tail.x, tail.y, 1, player.color, true);
      }
    }
  }

  // Spawn random orbs
  if (Math.random() < 0.2) {
    spawnOrb();
  }

  // Update leaderboard
  state.leaderboard = Object.values(state.players)
    .filter(p => p.state === 'alive')
    .sort((a, b) => b.score - a.score)
    .slice(0, 10)
    .map(p => ({ id: p.id, name: p.name, score: Math.floor(p.score), color: p.color }));

  // Track online player count
  state.playerCount = Object.keys(state.players).length;

  // Broadcast state
  io.emit('state', state);

}, 1000 / TICK_RATE);

async function startServer() {
  app.get('/api/health', (req, res) => {
    res.json({ status: 'ok' });
  });

  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    app.use(express.static('dist'));
  }

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`Server running on http://localhost:${PORT}`);
    startSSHServer();
  });
}

// ─── SSH Terminal Game Server ───────────────────────────────────────────────

const SSH_PORT = parseInt(process.env.SSH_PORT || '2222', 10);

const ESC = '\x1b';
const CSI = `${ESC}[`;
const CLEAR = `${CSI}2J${CSI}H`;
const HIDE_CURSOR = `${CSI}?25l`;
const SHOW_CURSOR = `${CSI}?25h`;
const RESET = `${CSI}0m`;
const DIM = `${CSI}2m`;
const BOLD = `${CSI}1m`;

function moveTo(row: number, col: number): string {
  return `${CSI}${row + 1};${col + 1}H`;
}

function hexToAnsi256(hex: string): number {
  const r = parseInt(hex.slice(1, 3), 16);
  const g = parseInt(hex.slice(3, 5), 16);
  const b = parseInt(hex.slice(5, 7), 16);
  const ri = Math.round(r / 255 * 5);
  const gi = Math.round(g / 255 * 5);
  const bi = Math.round(b / 255 * 5);
  return 16 + 36 * ri + 6 * gi + bi;
}

function fg256(colorIdx: number): string {
  return `${CSI}38;5;${colorIdx}m`;
}

function fgHex(hex: string): string {
  return fg256(hexToAnsi256(hex));
}

const PURPLE = fgHex('#9945FF');
const GREEN = fgHex('#14F195');

interface SSHPlayer {
  socket: ReturnType<typeof ioClient>;
  playerId: string | null;
  gameState: GameState | null;
  cols: number;
  rows: number;
  write: (data: string) => void;
  alive: boolean;
  localSegments: { x: number; y: number }[];
  localScore: number;
  localAngle: number;
  isBoosting: boolean;
  distanceAccumulator: number;
  lastTick: number;
  joined: boolean;
  isDead: boolean;
}

function renderFrame(p: SSHPlayer) {
  if (!p.gameState || !p.playerId) return;

  const player = p.gameState.players[p.playerId];
  const viewWidth = Math.min(p.cols - 2, 80);
  const viewHeight = Math.min(p.rows - 6, 40);

  let camX = 0, camY = 0;
  if (player && player.state === 'alive' && player.segments.length > 0) {
    camX = player.segments[0].x;
    camY = player.segments[0].y;
  }

  const worldToScreen = (wx: number, wy: number): [number, number] | null => {
    const sx = Math.round((wx - camX) * 2 + viewWidth / 2);
    const sy = Math.round(-(wy - camY) + viewHeight / 2);
    if (sx < 0 || sx >= viewWidth || sy < 0 || sy >= viewHeight) return null;
    return [sx, sy];
  };

  const buffer: string[][] = [];
  for (let y = 0; y < viewHeight; y++) {
    buffer[y] = [];
    for (let x = 0; x < viewWidth; x++) {
      buffer[y][x] = ' ';
    }
  }

  const boundary = WORLD_SIZE / 2;
  for (let wy = camY - viewHeight / 2; wy <= camY + viewHeight / 2; wy++) {
    for (const bx of [-boundary, boundary]) {
      const pos = worldToScreen(bx, wy);
      if (pos) buffer[pos[1]][pos[0]] = `${DIM}${PURPLE}|${RESET}`;
    }
  }
  for (let wx = camX - viewWidth / 4; wx <= camX + viewWidth / 4; wx++) {
    for (const by of [-boundary, boundary]) {
      const pos = worldToScreen(wx, by);
      if (pos) buffer[pos[1]][pos[0]] = `${DIM}${PURPLE}-${RESET}`;
    }
  }

  for (const orbId in p.gameState.orbs) {
    const orb = p.gameState.orbs[orbId];
    const pos = worldToScreen(orb.x, orb.y);
    if (pos) {
      buffer[pos[1]][pos[0]] = `${fgHex(orb.color)}*${RESET}`;
    }
  }

  for (const pid in p.gameState.players) {
    const snake = p.gameState.players[pid];
    if (snake.state !== 'alive' || snake.segments.length === 0) continue;
    const color = fgHex(snake.color);
    for (let i = 1; i < snake.segments.length; i++) {
      const pos = worldToScreen(snake.segments[i].x, snake.segments[i].y);
      if (pos) buffer[pos[1]][pos[0]] = `${color}o${RESET}`;
    }
    const headPos = worldToScreen(snake.segments[0].x, snake.segments[0].y);
    if (headPos) {
      const headChar = pid === p.playerId ? '@' : 'O';
      buffer[headPos[1]][headPos[0]] = `${BOLD}${color}${headChar}${RESET}`;
    }
  }

  let out = moveTo(0, 0);
  const title = `${PURPLE}NEON${GREEN}.SLITHER${RESET}`;
  const scoreText = player && player.state === 'alive'
    ? `${GREEN}Length: ${Math.floor(player.score)}${RESET}`
    : (p.isDead ? `${fgHex('#fb40ff')}YOU DIED - PRESS SPACE${RESET}` : '');
  const onlineText = `${GREEN}${p.gameState.playerCount || 0}${RESET}${DIM} online${RESET}`;
  out += `${title}  ${scoreText}  ${onlineText}\n`;
  out += `${DIM}${PURPLE}${'─'.repeat(viewWidth)}${RESET}\n`;

  for (let y = 0; y < viewHeight; y++) {
    out += buffer[y].join('') + '\n';
  }

  out += `${DIM}${PURPLE}${'─'.repeat(viewWidth)}${RESET}\n`;
  const controls = `${DIM}[A/D] Turn  [SPACE] Boost  [Q] Quit${RESET}`;
  const lb = p.gameState.leaderboard.slice(0, 5);
  const lbText = lb.map((e, i) => `${fgHex(e.color)}${i + 1}.${e.name}:${e.score}${RESET}`).join(' ');
  out += `${controls}  ${lbText}`;

  p.write(out);
}

function startSSHGameLoop(p: SSHPlayer) {
  const interval = setInterval(() => {
    if (!p.alive) { clearInterval(interval); return; }
    const now = Date.now();
    const delta = (now - p.lastTick) / 1000;
    p.lastTick = now;

    if (!p.gameState || !p.playerId) return;
    const serverPlayer = p.gameState.players[p.playerId];

    if (serverPlayer && serverPlayer.state === 'alive') {
      if (!p.joined && serverPlayer.segments.length > 0) {
        p.joined = true;
        p.localSegments = [...serverPlayer.segments];
        p.localScore = serverPlayer.score;
        p.localAngle = serverPlayer.currentAngle;
        p.distanceAccumulator = 0;
        p.isDead = false;
      }
      if (p.joined) {
        p.gameState.players[p.playerId].segments = p.localSegments;
        p.gameState.players[p.playerId].score = p.localScore;
      }
    } else if (serverPlayer && serverPlayer.state === 'dead') {
      p.joined = false;
      p.isDead = true;
    }

    renderFrame(p);
  }, 1000 / 15);
}

function handleSSHInput(p: SSHPlayer, data: Buffer): string | undefined {
  const key = data.toString();

  if (key === 'q' || key === 'Q' || key === '\x03') {
    p.alive = false;
    p.write(SHOW_CURSOR + CLEAR);
    p.socket.disconnect();
    return 'quit';
  }

  // Allow joining before playerId is set (space triggers join → init → playerId)
  if (key === ' ' || key === '\r' || key === '\n') {
    if (!p.playerId || !p.gameState) {
      p.socket.emit('join');
      p.joined = false;
      p.isDead = false;
      return;
    }
    const serverPlayer = p.gameState.players[p.playerId];
    if (!serverPlayer || serverPlayer.state === 'dead' || !p.joined) {
      p.socket.emit('join');
      p.joined = false;
      p.isDead = false;
      return;
    }
  }

  if (!p.gameState || !p.playerId) return;
  if (!p.joined) return;

  const delta = 1 / 15;
  if (key === 'a' || key === 'A' || key === '\x1b[D') p.localAngle += TURN_SPEED * delta * 3;
  if (key === 'd' || key === 'D' || key === '\x1b[C') p.localAngle -= TURN_SPEED * delta * 3;
  if (key === 'w' || key === 'W' || key === '\x1b[A') p.isBoosting = !p.isBoosting;

  const speed = (p.isBoosting && p.localScore > 10) ? BOOST_SPEED : BASE_SPEED;
  const moveDist = speed * delta;
  p.distanceAccumulator += moveDist;

  if (p.localSegments.length > 0) {
    const head = { ...p.localSegments[0] };
    head.x += Math.cos(p.localAngle) * moveDist;
    head.y += Math.sin(p.localAngle) * moveDist;
    const bound = WORLD_SIZE / 2;
    head.x = Math.max(-bound, Math.min(bound, head.x));
    head.y = Math.max(-bound, Math.min(bound, head.y));
    p.localSegments[0] = head;

    if (p.distanceAccumulator >= 0.4) {
      p.localSegments.unshift({ ...head });
      p.distanceAccumulator -= 0.4;
    }
    if (p.isBoosting && p.localScore > 10) p.localScore -= 3 * delta;

    const targetLength = Math.max(INITIAL_LENGTH, Math.floor(p.localScore));
    while (p.localSegments.length > targetLength) p.localSegments.pop();

    p.socket.emit('update_state', {
      segments: p.localSegments,
      score: p.localScore,
      currentAngle: p.localAngle,
      isBoosting: p.isBoosting,
      state: 'alive',
    });
  }
}

function startSSHServer() {
  const HOST_KEY_PATH = './ssh_host_key';
  if (!existsSync(HOST_KEY_PATH)) {
    console.log('Generating SSH host key...');
    try {
      execSync(`ssh-keygen -t rsa -b 2048 -f ${HOST_KEY_PATH} -N "" -q`);
    } catch {
      console.log('ssh-keygen not available, generating key via crypto...');
      const { generateKeyPairSync } = require('crypto');
      const { privateKey } = generateKeyPairSync('rsa', {
        modulusLength: 2048,
        privateKeyEncoding: { type: 'pkcs1', format: 'pem' },
        publicKeyEncoding: { type: 'pkcs1', format: 'pem' },
      });
      writeFileSync(HOST_KEY_PATH, privateKey);
    }
  }

  const hostKey = readFileSync(HOST_KEY_PATH);

  const sshServer = new ssh2.Server({ hostKeys: [hostKey] }, (client) => {
    console.log('SSH player connected');

    client.on('authentication', (ctx) => ctx.accept());

    client.on('ready', () => {
      client.on('session', (accept) => {
        const session = accept();

        session.on('pty', (accept) => { accept(); });

        session.on('shell', (accept) => {
          const stream = accept();
          const socket = ioClient(`http://localhost:${PORT}`);

          const sshPlayer: SSHPlayer = {
            socket,
            playerId: null,
            gameState: null,
            cols: 80,
            rows: 24,
            write: (data: string) => { try { stream.write(data); } catch {} },
            alive: true,
            localSegments: [],
            localScore: 10,
            localAngle: 0,
            isBoosting: false,
            distanceAccumulator: 0,
            lastTick: Date.now(),
            joined: false,
            isDead: false,
          };

          socket.on('connect', () => {
            sshPlayer.write(HIDE_CURSOR + CLEAR);
            sshPlayer.write(`${PURPLE}${BOLD}NEON${GREEN}.SLITHER${RESET}\n\n`);
            sshPlayer.write(`${DIM}Connected to arena!${RESET}\n`);
            sshPlayer.write(`${GREEN}Press SPACE to join the game${RESET}\n`);
            sshPlayer.write(`${DIM}Controls: A/D to turn, W to boost, Q to quit${RESET}\n`);
          });

          socket.on('init', (id: string) => {
            sshPlayer.playerId = id;
            startSSHGameLoop(sshPlayer);
          });

          socket.on('state', (gs: GameState) => {
            sshPlayer.gameState = gs;
          });

          stream.on('data', (data: Buffer) => {
            if (handleSSHInput(sshPlayer, data) === 'quit') {
              stream.end();
              client.end();
            }
          });

          session.on('window-change', (_accept: any, _reject: any, info: any) => {
            sshPlayer.cols = info.cols;
            sshPlayer.rows = info.rows;
          });

          stream.on('close', () => {
            sshPlayer.alive = false;
            socket.disconnect();
          });
        });
      });
    });

    client.on('error', (err) => {
      console.error('SSH client error:', err.message);
    });
  });

  sshServer.listen(SSH_PORT, '0.0.0.0', () => {
    console.log(`SSH game server on port ${SSH_PORT}`);
    console.log(`Connect: ssh -p ${SSH_PORT} play@<your-host>`);
  });
}

startServer();
