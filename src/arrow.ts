export type ArrowProposal = { kind: 'reverse' | 'explain'; targetId: string; message: string };
export type ArrowContext = { id: string; startArrowhead: string | null; endArrowhead: string | null };
export type ArrowRequest = { question: string; arrow: ArrowContext };

type Element = { id: string; type: string; version: number; versionNonce: number; locked: boolean; isDeleted: boolean };
type Arrow = Element & ArrowContext & { type: 'arrow' };

export function applyArrowProposal<T extends Element>(elements: readonly T[], snapshot: Arrow, proposal: ArrowProposal, nonce: number): T[] | null {
  const current = elements.find(e => e.id === snapshot.id);
  if (proposal.kind !== 'reverse' || proposal.targetId !== snapshot.id || !current || current.type !== 'arrow' ||
      current.isDeleted || current.locked || current.version !== snapshot.version || current.versionNonce !== snapshot.versionNonce ||
      snapshot.startArrowhead === snapshot.endArrowhead) return null;
  return elements.map(e => e === current ? {
    ...e, startArrowhead: snapshot.endArrowhead, endArrowhead: snapshot.startArrowhead,
    version: e.version + 1, versionNonce: nonce, updated: Date.now(),
  } : e);
}
