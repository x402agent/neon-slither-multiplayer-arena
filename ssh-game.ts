/**
 * SSH Terminal Snake Game Server
 *
 * Players connect via: ssh -p 2222 play@your-server.com
 * They play a multiplayer snake game rendered entirely in the terminal.
 *
 * Connects to the same Socket.io game server, so SSH players
 * play alongside web players in the same arena.
 */

import { Server as SSHServer } from 'ssh2';
import { readFileSync, existsSync } from 'fs';
import { execSync } from 'child_process';
import { io as ioClient, Socket } from 'socket.io-client';
import {
  GameState,
  Player,
  WORLD_SIZE,
  TURN_SPEED,
  BOOST_SPEED,
  BASE_SPEED,
  INITIAL_LENGTH,
  SEGMENT_SPACING,
} from './src/shared/types.ts';

const SSH_PORT = parseInt(process.env.SSH_PORT || '2222', 10);
const GAME_SERVER = process.env.GAME_SERVER_URL || 'http://localhost:3000';

// Generate host key if it doesn't exist
const HOST_KEY_PATH = './ssh_host_key';
if (!existsSync(HOST_KEY_PATH)) {
  console.log('Generating SSH host key...');
  execSync(`ssh-keygen -t rsa -b 2048 -f ${HOST_KEY_PATH} -N "" -q`);
}

const hostKey = readFileSync(HOST_KEY_PATH);

// ANSI color helpers
const ESC = '\x1b';
const CSI = `${ESC}[`;
const CLEAR = `${CSI}2J${CSI}H`;
const HIDE_CURSOR = `${CSI}?25l`;
const SHOW_CURSOR = `${CSI}?25h`;
const RESET = `${CSI}0m`;

function moveTo(row: number, col: number): string {
  return `${CSI}${row + 1};${col + 1}H`;
}

function hexToAnsi256(hex: string): number {
  const r = parseInt(hex.slice(1, 3), 16);
  const g = parseInt(hex.slice(3, 5), 16);
  const b = parseInt(hex.slice(5, 7), 16);
  // Map to 256-color palette (16-231 are 6x6x6 color cube)
  const ri = Math.round(r / 255 * 5);
  const gi = Math.round(g / 255 * 5);
  const bi = Math.round(b / 255 * 5);
  return 16 + 36 * ri + 6 * gi + bi;
}

function fg256(colorIdx: number): string {
  return `${CSI}38;5;${colorIdx}m`;
}

function bg256(colorIdx: number): string {
  return `${CSI}48;5;${colorIdx}m`;
}

function fgHex(hex: string): string {
  return fg256(hexToAnsi256(hex));
}

// Solana colors
const PURPLE = fgHex('#9945FF');
const GREEN = fgHex('#14F195');
const DIM = `${CSI}2m`;
const BOLD = `${CSI}1m`;

interface SSHPlayer {
  socket: Socket;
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

  // Find camera center (follow local player or spectate center)
  let camX = 0, camY = 0;
  if (player && player.state === 'alive' && player.segments.length > 0) {
    camX = player.segments[0].x;
    camY = player.segments[0].y;
  }

  // Map world coords to screen coords
  const worldToScreen = (wx: number, wy: number): [number, number] | null => {
    const sx = Math.round((wx - camX) * 2 + viewWidth / 2);
    const sy = Math.round(-(wy - camY) + viewHeight / 2);
    if (sx < 0 || sx >= viewWidth || sy < 0 || sy >= viewHeight) return null;
    return [sx, sy];
  };

  // Build frame buffer
  const buffer: string[][] = [];
  for (let y = 0; y < viewHeight; y++) {
    buffer[y] = [];
    for (let x = 0; x < viewWidth; x++) {
      buffer[y][x] = ' ';
    }
  }

  // Draw boundary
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

  // Draw orbs
  for (const orbId in p.gameState.orbs) {
    const orb = p.gameState.orbs[orbId];
    const pos = worldToScreen(orb.x, orb.y);
    if (pos) {
      buffer[pos[1]][pos[0]] = `${fgHex(orb.color)}*${RESET}`;
    }
  }

  // Draw all snakes
  for (const pid in p.gameState.players) {
    const snake = p.gameState.players[pid];
    if (snake.state !== 'alive' || snake.segments.length === 0) continue;

    const color = fgHex(snake.color);
    // Draw body
    for (let i = 1; i < snake.segments.length; i++) {
      const pos = worldToScreen(snake.segments[i].x, snake.segments[i].y);
      if (pos) {
        buffer[pos[1]][pos[0]] = `${color}o${RESET}`;
      }
    }
    // Draw head
    const headPos = worldToScreen(snake.segments[0].x, snake.segments[0].y);
    if (headPos) {
      const headChar = pid === p.playerId ? '@' : 'O';
      buffer[headPos[1]][headPos[0]] = `${BOLD}${color}${headChar}${RESET}`;
    }
  }

  // Compose output
  let out = moveTo(0, 0);

  // Header
  const title = `${PURPLE}NEON${GREEN}.SLITHER${RESET}`;
  const scoreText = player && player.state === 'alive'
    ? `${GREEN}Length: ${Math.floor(player.score)}${RESET}`
    : (p.isDead ? `${fgHex('#fb40ff')}YOU DIED${RESET}` : '');
  const onlineText = `${GREEN}${p.gameState.playerCount || 0}${RESET}${DIM} online${RESET}`;
  out += `${title}  ${scoreText}  ${onlineText}\n`;
  out += `${DIM}${PURPLE}${'─'.repeat(viewWidth)}${RESET}\n`;

  // Game area
  for (let y = 0; y < viewHeight; y++) {
    out += buffer[y].join('') + '\n';
  }

  // Footer
  out += `${DIM}${PURPLE}${'─'.repeat(viewWidth)}${RESET}\n`;
  const controls = `${DIM}[A/D] Turn  [SPACE] Boost  [Q] Quit${RESET}`;

  // Leaderboard in footer
  const lb = p.gameState.leaderboard.slice(0, 5);
  const lbText = lb.map((e, i) => `${fgHex(e.color)}${i + 1}.${e.name}:${e.score}${RESET}`).join(' ');
  out += `${controls}  ${lbText}`;

  p.write(out);
}

function startGameLoop(p: SSHPlayer) {
  const interval = setInterval(() => {
    if (!p.alive) {
      clearInterval(interval);
      return;
    }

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
        // Use local state for rendering
        p.gameState.players[p.playerId].segments = p.localSegments;
        p.gameState.players[p.playerId].score = p.localScore;
      }
    } else if (serverPlayer && serverPlayer.state === 'dead') {
      p.joined = false;
      p.isDead = true;
    }

    renderFrame(p);
  }, 1000 / 15); // 15 FPS terminal rendering
}

function handleInput(p: SSHPlayer, data: Buffer) {
  const key = data.toString();

  // q to quit
  if (key === 'q' || key === 'Q' || key === '\x03') {
    p.alive = false;
    p.write(SHOW_CURSOR + CLEAR);
    p.socket.disconnect();
    return 'quit';
  }

  if (!p.gameState || !p.playerId) return;
  const serverPlayer = p.gameState.players[p.playerId];

  // Space/Enter to join/respawn
  if (key === ' ' || key === '\r' || key === '\n') {
    if (!serverPlayer || serverPlayer.state === 'dead' || !p.joined) {
      p.socket.emit('join');
      p.joined = false; // Will be set true when server confirms
      p.isDead = false;
      return;
    }
  }

  if (!p.joined) return;

  const delta = 1 / 15;

  // Movement
  if (key === 'a' || key === 'A' || key === '\x1b[D') {
    p.localAngle += TURN_SPEED * delta * 3;
  }
  if (key === 'd' || key === 'D' || key === '\x1b[C') {
    p.localAngle -= TURN_SPEED * delta * 3;
  }

  // Boost toggle
  if (key === 'w' || key === 'W' || key === '\x1b[A') {
    p.isBoosting = !p.isBoosting;
  }

  // Update local position
  const speed = (p.isBoosting && p.localScore > 10) ? BOOST_SPEED : BASE_SPEED;
  const moveDist = speed * delta;
  p.distanceAccumulator += moveDist;

  if (p.localSegments.length > 0) {
    const head = { ...p.localSegments[0] };
    head.x += Math.cos(p.localAngle) * moveDist;
    head.y += Math.sin(p.localAngle) * moveDist;

    const boundary = WORLD_SIZE / 2;
    head.x = Math.max(-boundary, Math.min(boundary, head.x));
    head.y = Math.max(-boundary, Math.min(boundary, head.y));

    p.localSegments[0] = head;

    if (p.distanceAccumulator >= 0.4) {
      p.localSegments.unshift({ ...head });
      p.distanceAccumulator -= 0.4;
    }

    if (p.isBoosting && p.localScore > 10) {
      p.localScore -= 3 * delta;
    }

    const targetLength = Math.max(INITIAL_LENGTH, Math.floor(p.localScore));
    while (p.localSegments.length > targetLength) {
      p.localSegments.pop();
    }

    // Send to server
    p.socket.emit('update_state', {
      segments: p.localSegments,
      score: p.localScore,
      currentAngle: p.localAngle,
      isBoosting: p.isBoosting,
      state: 'alive',
    });
  }

  return;
}

// --- SSH Server ---

const sshServer = new SSHServer({ hostKeys: [hostKey] }, (client) => {
  console.log('SSH client connected');

  client.on('authentication', (ctx) => {
    // Accept all connections (no auth required for game)
    ctx.accept();
  });

  client.on('ready', () => {
    client.on('session', (accept) => {
      const session = accept();

      session.on('pty', (accept, _reject, info) => {
        accept();
      });

      session.on('shell', (accept) => {
        const stream = accept();

        // Connect to game server via Socket.io
        const socket = ioClient(GAME_SERVER);

        const sshPlayer: SSHPlayer = {
          socket,
          playerId: null,
          gameState: null,
          cols: 80,
          rows: 24,
          write: (data: string) => {
            try { stream.write(data); } catch {}
          },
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
          startGameLoop(sshPlayer);
        });

        socket.on('state', (state: GameState) => {
          sshPlayer.gameState = state;
        });

        stream.on('data', (data: Buffer) => {
          const result = handleInput(sshPlayer, data);
          if (result === 'quit') {
            stream.end();
            client.end();
          }
        });

        session.on('window-change', (accept: any, _reject: any, info: any) => {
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
  console.log(`SSH game server listening on port ${SSH_PORT}`);
  console.log(`Connect with: ssh -p ${SSH_PORT} play@localhost`);
});
