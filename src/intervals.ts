export type Coverage = 'full' | 'partial' | 'none';

interface Node {
  lo: number;
  hi: number;
  height: number;
  left: Node | null;
  right: Node | null;
}

function height(n: Node | null): number {
  return n === null ? 0 : n.height;
}

function update(n: Node): void {
  n.height = 1 + Math.max(height(n.left), height(n.right));
}

function rotateRight(y: Node): Node {
  const x = y.left as Node;
  const t = x.right;
  x.right = y;
  y.left = t;
  update(y);
  update(x);
  return x;
}

function rotateLeft(x: Node): Node {
  const y = x.right as Node;
  const t = y.left;
  y.left = x;
  x.right = t;
  update(x);
  update(y);
  return y;
}

function rebalance(n: Node): Node {
  update(n);
  const bf = height(n.left) - height(n.right);
  if (bf > 1) {
    const left = n.left as Node;
    if (height(left.left) < height(left.right)) {
      n.left = rotateLeft(left);
    }
    return rotateRight(n);
  }
  if (bf < -1) {
    const right = n.right as Node;
    if (height(right.right) < height(right.left)) {
      n.right = rotateRight(right);
    }
    return rotateLeft(n);
  }
  return n;
}

function insertNode(root: Node | null, node: Node): Node {
  if (root === null) return node;
  if (node.lo < root.lo) {
    root.left = insertNode(root.left, node);
  } else {
    root.right = insertNode(root.right, node);
  }
  return rebalance(root);
}

function minNode(root: Node): Node {
  let cur = root;
  while (cur.left !== null) cur = cur.left;
  return cur;
}

function removeNode(root: Node | null, lo: number): Node | null {
  if (root === null) return null;
  if (lo < root.lo) {
    root.left = removeNode(root.left, lo);
  } else if (lo > root.lo) {
    root.right = removeNode(root.right, lo);
  } else {
    if (root.left === null) return root.right;
    if (root.right === null) return root.left;
    const succ = minNode(root.right);
    root.lo = succ.lo;
    root.hi = succ.hi;
    root.right = removeNode(root.right, succ.lo);
  }
  return rebalance(root);
}

function predecessor(root: Node | null, key: number): Node | null {
  let result: Node | null = null;
  let cur = root;
  while (cur !== null) {
    if (cur.lo <= key) {
      result = cur;
      cur = cur.right;
    } else {
      cur = cur.left;
    }
  }
  return result;
}

function successor(root: Node | null, key: number): Node | null {
  let result: Node | null = null;
  let cur = root;
  while (cur !== null) {
    if (cur.lo > key) {
      result = cur;
      cur = cur.left;
    } else {
      cur = cur.right;
    }
  }
  return result;
}

/**
 * Set of merged, disjoint, non-adjacent inclusive line ranges backed by a
 * deterministic AVL tree. Guarantees O(log n) per operation regardless of
 * insertion order, so untrusted inputs cannot degrade it to quadratic scans.
 */
export class IntervalSet {
  private root: Node | null = null;
  private count = 0;

  get size(): number {
    return this.count;
  }

  clear(): void {
    this.root = null;
    this.count = 0;
  }

  coverage(lo: number, hi: number): Coverage {
    const pred = predecessor(this.root, lo);
    if (pred !== null && pred.hi >= lo) {
      return pred.hi >= hi ? 'full' : 'partial';
    }
    const succ = successor(this.root, lo);
    if (succ !== null && succ.lo <= hi) {
      return 'partial';
    }
    return 'none';
  }

  add(lo: number, hi: number): void {
    let nLo = lo;
    let nHi = hi;
    for (;;) {
      const pred = predecessor(this.root, nLo);
      if (pred !== null && pred.hi + 1 >= nLo) {
        const predLo = pred.lo;
        const predHi = pred.hi;
        this.root = removeNode(this.root, predLo);
        this.count -= 1;
        if (predLo < nLo) nLo = predLo;
        if (predHi > nHi) nHi = predHi;
        continue;
      }
      const succ = successor(this.root, nLo);
      if (succ !== null && succ.lo <= nHi + 1) {
        const succLo = succ.lo;
        const succHi = succ.hi;
        this.root = removeNode(this.root, succLo);
        this.count -= 1;
        if (succLo < nLo) nLo = succLo;
        if (succHi > nHi) nHi = succHi;
        continue;
      }
      break;
    }
    this.root = insertNode(this.root, { lo: nLo, hi: nHi, height: 1, left: null, right: null });
    this.count += 1;
  }
}
