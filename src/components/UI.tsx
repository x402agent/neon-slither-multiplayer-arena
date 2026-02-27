/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
*/

import { useGameStore } from '../store/gameStore';
import { motion, AnimatePresence } from 'framer-motion';
import { ExternalLink, Trophy, Users } from 'lucide-react';

export function UI() {
  const { gameState, playerId, joinGame } = useGameStore();

  const player = playerId && gameState ? gameState.players[playerId] : null;
  const isAlive = player?.state === 'alive';
  const isDead = player?.state === 'dead';
  const playerCount = gameState?.playerCount ?? 0;

  const handleOpenNewTab = () => {
    window.open(window.location.href, '_blank');
  };

  if (!gameState) {
    return (
      <div className="absolute inset-0 flex items-center justify-center bg-black">
        <div className="flex flex-col items-center gap-4">
          <div className="w-12 h-12 border-4 border-t-transparent rounded-full animate-spin" style={{ borderColor: '#9945FF', borderTopColor: 'transparent' }} />
          <p className="text-white font-mono animate-pulse">CONNECTING TO ARENA...</p>
        </div>
      </div>
    );
  }

  return (
    <div className="absolute inset-0 pointer-events-none flex flex-col justify-between p-4">
      {/* Top Bar */}
      <div className="flex justify-between items-start pointer-events-auto relative">
        <div className="flex flex-col gap-2 z-10">
          <h1 className="text-3xl font-black tracking-tighter" style={{ color: '#14F195', textShadow: '0 0 20px rgba(20,241,149,0.5)' }}>
            NEON<span style={{ color: '#9945FF' }}>.SLITHER</span>
          </h1>
          {isAlive && (
            <div className="text-xl font-mono font-bold" style={{ color: '#14F195' }}>
              Length: {Math.floor(player.score)}
            </div>
          )}
        </div>

        {/* Controls Hint */}
        <div className="absolute left-1/2 -translate-x-1/2 top-0 flex gap-2 opacity-80 pointer-events-none hidden sm:flex">
          <div className="flex items-center gap-2 text-xs font-mono text-white px-3 py-1.5 rounded-full backdrop-blur-sm" style={{ background: 'rgba(153,69,255,0.1)', borderColor: 'rgba(153,69,255,0.3)', borderWidth: 1 }}>
            <span className="font-bold px-1.5 py-0.5 rounded text-white" style={{ background: 'rgba(153,69,255,0.3)' }}>A</span>
            <span className="font-bold px-1.5 py-0.5 rounded text-white" style={{ background: 'rgba(153,69,255,0.3)' }}>D</span>
            <span className="uppercase tracking-wider text-[10px]" style={{ color: 'rgba(153,69,255,0.7)' }}>Turn</span>
          </div>
          <div className="flex items-center gap-2 text-xs font-mono text-white px-3 py-1.5 rounded-full backdrop-blur-sm" style={{ background: 'rgba(20,241,149,0.1)', borderColor: 'rgba(20,241,149,0.3)', borderWidth: 1 }}>
            <span className="font-bold px-1.5 py-0.5 rounded text-white" style={{ background: 'rgba(20,241,149,0.3)' }}>SPACE</span>
            <span className="uppercase tracking-wider text-[10px]" style={{ color: 'rgba(20,241,149,0.7)' }}>Boost</span>
          </div>
        </div>

        <div className="flex items-center gap-3 z-10">
          {/* Online Player Count */}
          <div className="flex items-center gap-2 px-3 py-2 backdrop-blur-md rounded-full text-sm font-mono" style={{ background: 'rgba(20,241,149,0.1)', border: '1px solid rgba(20,241,149,0.3)' }}>
            <Users size={14} style={{ color: '#14F195' }} />
            <span style={{ color: '#14F195' }}>{playerCount}</span>
            <span className="text-white/50 text-xs">online</span>
          </div>
          <button
            type="button"
            onClick={handleOpenNewTab}
            className="flex items-center gap-2 px-4 py-2 backdrop-blur-md rounded-full text-white text-sm font-bold transition-colors"
            style={{ background: 'rgba(153,69,255,0.2)', border: '1px solid rgba(153,69,255,0.4)' }}
          >
            <ExternalLink size={16} />
            <span>New Tab</span>
          </button>
        </div>
      </div>

      {/* Leaderboard */}
      {gameState && gameState.leaderboard.length > 0 && (
        <div className="absolute top-20 right-4 w-64 backdrop-blur-md rounded-2xl p-4 pointer-events-auto" style={{ background: 'rgba(10,0,30,0.6)', border: '1px solid rgba(153,69,255,0.2)' }}>
          <div className="flex items-center gap-2 mb-4 font-semibold" style={{ color: '#14F195' }}>
            <Trophy size={18} style={{ color: '#14F195' }} />
            <h2>LEADERBOARD</h2>
          </div>
          <div className="flex flex-col gap-2">
            {gameState.leaderboard.map((entry, i) => (
              <div key={entry.id} className="flex justify-between items-center text-sm">
                <div className="flex items-center gap-2 truncate">
                  <span className="w-4" style={{ color: 'rgba(153,69,255,0.5)' }}>{i + 1}.</span>
                  <span style={{ color: entry.color }} className="font-medium truncate max-w-[120px]">
                    {entry.name}
                  </span>
                </div>
                <span className="font-mono text-white/80">{entry.score}</span>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Menus */}
      <AnimatePresence>
        {(!player || isDead) && (
          <motion.div
            initial={{ opacity: 0, scale: 0.9 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0, scale: 0.9 }}
            className="absolute inset-0 flex items-center justify-center pointer-events-auto backdrop-blur-sm"
            style={{ background: 'rgba(0,0,0,0.6)' }}
          >
            <div className="p-8 rounded-3xl shadow-2xl max-w-md w-full flex flex-col items-center gap-6" style={{ background: 'rgba(10,0,30,0.9)', border: '1px solid rgba(153,69,255,0.3)' }}>
              {isDead && (
                <div className="text-center">
                  <h2 className="text-4xl font-black mb-2" style={{ color: '#fb40ff' }}>YOU DIED</h2>
                  <p className="text-white/60">Final Length: {Math.floor(player.score)}</p>
                </div>
              )}

              {!isDead && (
                <div className="text-center">
                  <h2 className="text-3xl font-black mb-2" style={{ color: '#9945FF', textShadow: '0 0 20px rgba(153,69,255,0.5)' }}>JOIN ARENA</h2>
                  <p className="text-white/60 text-sm">Steer with A/D or Left/Right. Space to boost.</p>
                  {playerCount > 0 && (
                    <p className="text-sm mt-2" style={{ color: '#14F195' }}>{playerCount} player{playerCount !== 1 ? 's' : ''} online</p>
                  )}
                </div>
              )}

              <button
                type="button"
                onClick={joinGame}
                className="w-full py-4 font-bold rounded-xl transition-all active:scale-95 text-black"
                style={{ background: 'linear-gradient(135deg, #9945FF, #14F195)' }}
              >
                {isDead ? 'RESPAWN' : 'PLAY'}
              </button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
