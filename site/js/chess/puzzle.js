// Puzzle rules, no DOM: shared by the page and the tests.
//
// Puzzles are rows from the Lichess puzzle database (tools/import-puzzles.mjs).
// Lichess convention: the FEN is the position *before* the opponent's last
// move, which is moves[0]. The solver plays moves[1], moves[3], ...; the
// opponent's replies are moves[2], moves[4], ...

export const uci = (m) => m.from + m.to + (m.promotion ?? '');
export const toMove = (u) => ({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: u[4] });

// All legal moves that deliver mate, found by trying each one.
export function findMates(chess) {
  const mates = [];
  for (const m of chess.moves({ verbose: true })) {
    chess.move({ from: m.from, to: m.to, promotion: m.promotion });
    if (chess.isCheckmate()) mates.push(m);
    chess.undo();
  }
  return mates;
}

export function parse(row) {
  const [id, fen, moves, rating, popularity, plays, themes, game] = row;
  return { id, fen, moves: moves.split(' '), rating, popularity, plays, themes: themes.split(' '), game };
}

export const isMate = (p) => p.themes.includes('mate');

// Judge the solver's move, already played on `chess`, against step `ply`.
// Like Lichess: the stored move is right, and so is any move that mates,
// even when the database has a different mating move.
//   'wrong' | 'continue' (opponent replies with moves[ply + 1]) | 'solved'
export function judge(chess, p, ply, move) {
  if (chess.isCheckmate()) return 'solved';
  if (uci(move) !== p.moves[ply]) return 'wrong';
  return ply + 1 >= p.moves.length ? 'solved' : 'continue';
}

// Plain-language names for the Lichess theme tags shown on the page.
const NAMES = {
  mateIn1: 'mate in one', mateIn2: 'mate in two', mateIn3: 'mate in three', mateIn4: 'mate in four', mateIn5: 'mate in five',
  discoveredAttack: 'discovered attack', doubleCheck: 'double check', xRayAttack: 'x-ray', quietMove: 'quiet move',
  capturingDefender: 'capturing the defender', trappedPiece: 'trapped piece', underPromotion: 'underpromotion',
  enPassant: 'en passant', exposedKing: 'exposed king', attackingF2F7: 'attack on f2/f7', defensiveMove: 'defensive move',
  backRankMate: 'back-rank mate', smotheredMate: 'smothered mate', killBoxMate: 'kill box mate', vukovicMate: 'Vuković mate',
  arabianMate: 'Arabian mate', anastasiaMate: 'Anastasia’s mate', bodenMate: 'Boden’s mate', dovetailMate: 'dovetail mate',
  hookMate: 'hook mate', doubleBishopMate: 'double bishop mate', advancedPawn: 'advanced pawn', hangingPiece: 'hanging piece',
};
// Tags that describe length, phase or outcome rather than the idea.
const QUIET = new Set(['mate', 'short', 'long', 'veryLong', 'oneMove', 'advantage', 'crushing', 'equality', 'opening',
  'middlegame', 'endgame', 'master', 'masterVsMaster', 'superGM']);
export const themeNames = (p) => p.themes.filter((t) => !QUIET.has(t))
  .map((t) => NAMES[t] ?? t.replace(/([A-Z])/g, ' $1').toLowerCase());
