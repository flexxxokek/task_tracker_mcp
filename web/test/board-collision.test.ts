// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import type { CollisionDetection } from '@dnd-kit/core';
import { boardCollisionDetection } from '../src/tracker/Board';

function rect(left: number, top: number, width: number, height: number) {
  return { left, top, width, height, right: left + width, bottom: top + height };
}

function collisionArgs(
  overrides: Partial<Parameters<CollisionDetection>[0]> = {},
): Parameters<CollisionDetection>[0] {
  const droppableRects = new Map<string, ReturnType<typeof rect>>([
    ['task:1', rect(0, 120, 248, 90)],
    ['task:2', rect(0, 220, 248, 90)],
    ['task:3', rect(260, 220, 248, 90)],
    ['column:inbox', rect(0, 100, 248, 850)],
    ['column:todo', rect(260, 100, 248, 850)],
  ]);
  const droppableContainers = [...droppableRects.keys()].map((id) => ({ id })) as never[];
  const dragged = rect(0, 120, 248, 90);
  return {
    active: {
      id: 'task:1',
      data: { current: {} },
      rect: { current: dragged },
    } as never,
    collisionRect: dragged as never,
    droppableRects: droppableRects as never,
    droppableContainers,
    pointerCoordinates: { x: 384, y: 500 },
    ...overrides,
  };
}

describe('board collision detection', () => {
  it('drops into an empty column when an Inbox card is closer by corners', () => {
    // Pointer is in the middle of the empty Todo column; closestCorners used
    // to pick task:2 / inbox column instead of column:todo.
    const collisions = boardCollisionDetection(collisionArgs());
    expect(collisions.map((c) => String(c.id))).toEqual(['column:todo']);
  });

  it('prefers a card under the pointer over its column', () => {
    const collisions = boardCollisionDetection(
      collisionArgs({ pointerCoordinates: { x: 384, y: 250 } }),
    );
    expect(collisions.map((c) => String(c.id))).toEqual(['task:3']);
  });

  it('uses the column when the pointer is over its empty body or header', () => {
    for (const pointerCoordinates of [
      { x: 300, y: 160 },
      { x: 384, y: 700 },
    ]) {
      const collisions = boardCollisionDetection(collisionArgs({ pointerCoordinates }));
      expect(collisions.map((c) => String(c.id))).toEqual(['column:todo']);
    }
  });

  it('falls back to the nearest column when the pointer is in a gap', () => {
    const collisions = boardCollisionDetection(
      collisionArgs({ pointerCoordinates: { x: 254, y: 500 } }),
    );
    expect(String(collisions[0]?.id).startsWith('column:')).toBe(true);
  });
});
