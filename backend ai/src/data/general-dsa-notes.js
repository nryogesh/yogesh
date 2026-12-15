const publishedCodeExamples = {
  'programming-fundamentals': {
    java: 'int sum = 0;\nfor (int value : values) {\n    sum += value;\n}',
    c: 'int sum = 0;\nfor (int i = 0; i < n; i++) {\n    sum += values[i];\n}',
    cpp: 'int sum = 0;\nfor (int value : values) {\n    sum += value;\n}',
    python: 'total = 0\nfor value in values:\n    total += value',
  },
  arrays: {
    java: 'int max = values[0];\nfor (int i = 1; i < values.length; i++) {\n    max = Math.max(max, values[i]);\n}',
    c: 'int max = values[0];\nfor (int i = 1; i < n; i++) {\n    if (values[i] > max) max = values[i];\n}',
    cpp: 'int max = *max_element(values.begin(), values.end());',
    python: 'maximum = max(values)',
  },
  strings: {
    java: 'int left = 0, right = s.length() - 1;\nwhile (left < right) {\n    if (s.charAt(left++) != s.charAt(right--)) return false;\n}',
    c: 'for (int left = 0, right = (int)strlen(s) - 1; left < right; left++, right--) {\n    if (s[left] != s[right]) return 0;\n}',
    cpp: 'string reversed(s.rbegin(), s.rend());\nbool palindrome = s == reversed;',
    python: 'palindrome = s == s[::-1]',
  },
  'linked-lists': {
    java: 'Node current = head;\nwhile (current != null) {\n    current = current.next;\n}',
    c: 'Node *current = head;\nwhile (current != NULL) {\n    current = current->next;\n}',
    cpp: 'Node* current = head;\nwhile (current != nullptr) {\n    current = current->next;\n}',
    python: 'current = head\nwhile current is not None:\n    current = current.next',
  },
  stacks: {
    java: 'Deque<Integer> stack = new ArrayDeque<>();\nstack.push(value);\nint top = stack.pop();',
    c: 'stack[top++] = value;\nint topValue = stack[--top];',
    cpp: 'std::stack<int> stack;\nstack.push(value);\nint top = stack.top();\nstack.pop();',
    python: 'stack.append(value)\ntop = stack.pop()',
  },
  queues: {
    java: 'Deque<Integer> queue = new ArrayDeque<>();\nqueue.offer(value);\nint first = queue.poll();',
    c: 'queue[rear++] = value;\nint first = queue[front++];',
    cpp: 'std::queue<int> queue;\nqueue.push(value);\nint first = queue.front();\nqueue.pop();',
    python: 'from collections import deque\nqueue = deque()\nqueue.append(value)\nfirst = queue.popleft()',
  },
  searching: {
    java: 'int low = 0, high = values.length - 1;\nwhile (low <= high) {\n    int mid = low + (high - low) / 2;\n    if (values[mid] == target) return mid;\n}',
    c: 'while (low <= high) {\n    int mid = low + (high - low) / 2;\n    if (values[mid] == target) return mid;\n}',
    cpp: 'int index = lower_bound(values.begin(), values.end(), target) - values.begin();',
    python: 'import bisect\nindex = bisect.bisect_left(values, target)',
  },
  sorting: {
    java: 'for (int i = 1; i < values.length; i++) {\n    int key = values[i], j = i - 1;\n    while (j >= 0 && values[j] > key) values[j + 1] = values[j--];\n    values[j + 1] = key;\n}',
    c: 'for (int i = 1; i < n; i++) {\n    int key = values[i], j = i - 1;\n    while (j >= 0 && values[j] > key) values[j + 1] = values[j--];\n    values[j + 1] = key;\n}',
    cpp: 'std::sort(values.begin(), values.end());',
    python: 'values.sort()',
  },
  recursion: {
    java: 'int factorial(int n) {\n    if (n <= 1) return 1;\n    return n * factorial(n - 1);\n}',
    c: 'int factorial(int n) {\n    if (n <= 1) return 1;\n    return n * factorial(n - 1);\n}',
    cpp: 'int factorial(int n) {\n    if (n <= 1) return 1;\n    return n * factorial(n - 1);\n}',
    python: 'def factorial(n):\n    if n <= 1:\n        return 1\n    return n * factorial(n - 1)',
  },
  trees: {
    java: 'int depth(Node node) {\n    if (node == null) return 0;\n    return 1 + Math.max(depth(node.left), depth(node.right));\n}',
    c: 'int depth(Node *node) {\n    if (!node) return 0;\n    int left = depth(node->left), right = depth(node->right);\n    return 1 + (left > right ? left : right);\n}',
    cpp: 'int depth(Node* node) {\n    if (!node) return 0;\n    return 1 + max(depth(node->left), depth(node->right));\n}',
    python: 'def depth(node):\n    if node is None:\n        return 0\n    return 1 + max(depth(node.left), depth(node.right))',
  },
}

const topicDetails = {
  'binary-search-trees': ['searching and ordered tree navigation', 'Binary Search Tree', 'The left side holds smaller values and the right side holds larger values.', 'O(h) average search time'],
  heaps: ['priority selection and extrema', 'Heap', 'The most urgent item stays at the root instead of waiting in a linear list.', 'O(log n) insert and removal'],
  hashing: ['constant-time lookup and key-value storage', 'Hash Table', 'A hash function is like a library catalog that directs you to a shelf quickly.', 'Average O(1) lookup'],
  graphs: ['networks and reachability', 'Graph', 'Roads, social networks and dependencies can all be modeled as nodes and edges.', 'O(V + E) for traversal'],
  backtracking: ['exploring choices and undoing failed paths', 'Backtracking', 'It is like trying routes in a maze and marking a dead end before returning.', 'Depends on the search tree'],
  greedy: ['making locally optimal decisions', 'Greedy Algorithm', 'Paying with the largest useful coin first is a greedy choice.', 'Usually O(n log n) or O(n) with a sorted input'],
  'dynamic-programming': ['overlapping subproblems and reusable states', 'Dynamic Programming', 'A completed multiplication table avoids recomputing the same entries.', 'State count times transition cost'],
  tries: ['prefix lookup and autocomplete', 'Trie', 'A dictionary organized by shared prefixes lets words share paths.', 'O(length) per key'],
  'disjoint-set-union': ['union and connectivity queries', 'Disjoint Set Union', 'Group labels merge as soon as two teams become connected.', 'Nearly O(1) amortized per operation'],
}

function fallbackCode(topicId) {
  return {
    java: `// ${topicId} warm-up\nint result = 0;\nfor (int i = 0; i < 5; i++) {\n    result += i;\n}`,
    c: `// ${topicId} warm-up\nint result = 0;\nfor (int i = 0; i < 5; i++) {\n    result += i;\n}`,
    cpp: `// ${topicId} warm-up\nint result = 0;\nfor (int i = 0; i < 5; i++) {\n    result += i;\n}`,
    python: `# ${topicId} warm-up\nresult = sum(range(5))`,
  }
}

export function createGeneralDsaNotes(topic) {
  const details = topicDetails[topic.id]
  const complexity = topic.complexityNote || 'Use the worst-case, average-case and extra-space requirements from the selected algorithm.'
  const operations = topic.keyConcepts?.length
    ? topic.keyConcepts.slice(0, 8)
    : [topic.name, 'traversal', 'update', 'validation']
  const steps = topic.workedExample?.steps?.length
    ? topic.workedExample.steps
    : [
        `Identify the input and the result required for ${topic.name}.`,
        'Choose a suitable invariant or state representation.',
        'Apply one operation at a time and verify the state.',
        'Check edge cases and summarize the result.',
      ]
  const practice = topic.assignments?.length
    ? topic.assignments.map((assignment) => assignment.title)
    : [`Implement a beginner-level ${topic.name} exercise`, `Solve an edge-case variation of ${topic.name}`, `Explain the ${topic.name} complexity trade-off`]

  return {
    introduction: topic.description,
    what: `${topic.name} is a DSA concept used for ${details?.[0] || 'organizing data and solving a well-defined problem'}.`,
    why: details?.[1]
      ? `The ${details[1]} abstraction makes the repeated operations and state changes easier to reason about.`
      : `The ${topic.name} pattern gives a repeatable way to model the problem and verify progress.`,
    analogy: details?.[2] || 'Think of the concept as a repeatable system: define the state, perform one operation, and verify that the invariant still holds.',
    beginner: topic.lessonSections?.length
      ? topic.lessonSections.map((section) => section.explanation).join(' ')
      : `Start with the smallest valid input, describe its state, then expand the input one operation at a time. ${topic.description}`,
    how: steps.join(' '),
    operations,
    steps,
    dryRun: topic.workedExample?.dryRun || 'For the smallest input, record the initial state, apply each operation once, and confirm the final state before generalizing.',
    timeComplexity: details?.[3] || complexity,
    spaceComplexity: 'Use only the additional storage required by the algorithm; recursive solutions may also use call-stack space.',
    mistakes: topic.commonMistakes?.length
      ? topic.commonMistakes
      : ['Using the wrong boundary', 'Updating state too early or too late', 'Missing an empty or single-element case', 'Ignoring the required memory cost'],
    interview: `${topic.name} is interview-relevant because it tests modeling, invariants, edge cases and complexity reasoning. Explain the approach before optimizing.`,
    related: [
      ...topic.prerequisites,
      ...(topic.keyConcepts || []).slice(0, 3),
    ].filter(Boolean),
    practice,
    codeExamples: publishedCodeExamples[topic.id] || fallbackCode(topic.id),
  }
}
