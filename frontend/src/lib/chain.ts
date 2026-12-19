import { sha256Hex } from './crypto';

// Offline payment history, kept as hash-linked blocks (simulated, held by one bank).
const KEY = 'pocketupi_chain_v1';
export type BlockType = 'ISSUED' | 'RECEIVED' | 'SETTLED';
export interface Block { n: number; type: BlockType; tx_ref: string; payer: string; payee: string; amount: number; at: string; prev: string; hash: string }

export const getChain = (): Block[] => {
  try { return JSON.parse(localStorage.getItem(KEY) || '[]'); } catch { return []; }
};

export function clearChain() {
  try { localStorage.removeItem(KEY); } catch { /* storage optional */ }
  window.dispatchEvent(new Event('pocketupi-chain'));
}
const body = (b: Block) => JSON.stringify({ n: b.n, type: b.type, tx_ref: b.tx_ref, payer: b.payer, payee: b.payee, amount: b.amount, at: b.at, prev: b.prev });

export async function addBlock(type: BlockType, v: { tx_ref: string; payer_vpa: string; payee_vpa: string; amount: number | string }) {
  const chain = getChain();
  if (chain.some((b) => b.type === type && b.tx_ref === v.tx_ref)) return;
  const b: Block = { n: chain.length + 1, type, tx_ref: v.tx_ref, payer: v.payer_vpa, payee: v.payee_vpa, amount: Number(v.amount), at: new Date().toISOString(), prev: chain.at(-1)?.hash || 'GENESIS', hash: '' };
  b.hash = await sha256Hex(body(b));
  try { localStorage.setItem(KEY, JSON.stringify([...chain, b])); } catch { /* storage optional */ }
  window.dispatchEvent(new Event('pocketupi-chain'));
}

export async function chainIntact(chain: Block[]) {
  for (let i = 0; i < chain.length; i++) {
    if (chain[i].prev !== (chain[i - 1]?.hash || 'GENESIS') || chain[i].hash !== (await sha256Hex(body(chain[i])))) return false;
  }
  return true;
}
