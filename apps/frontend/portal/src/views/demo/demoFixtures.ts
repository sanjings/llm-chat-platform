export type DemoMessage = {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  reasoning?: string | null;
  modelId?: string | null;
};

export type DemoSession = {
  id: string;
  title: string;
  subtitle: string;
  systemPreset?: string | null;
  messages: DemoMessage[];
};

export const DEMO_SESSIONS: readonly DemoSession[] = [
  {
    id: 'demo-model-relay',
    title: '多模型接力与思考链',
    subtitle: '同会话切换模型 · 思考过程折叠',
    systemPreset: null,
    messages: [
      {
        id: 'demo-model-relay-1',
        role: 'user',
        content: '同一会话里中途切换模型，上下文和思考链会怎样表现？'
      },
      {
        id: 'demo-model-relay-2',
        role: 'assistant',
        modelId: 'qwen3.7-plus',
        reasoning: '先区分历史消息与后续回复：切换模型只影响之后的消息，历史保持原样。再说明深度思考能力因模型而异。',
        content: [
          '在 Vento 里，会话内切换模型只影响**后续消息**：',
          '',
          '- 历史消息原样保留，不会重新生成或丢失上下文',
          '- 每条助手回复单独记录 `modelId`，页面上能看到模型短标识',
          '- 深度思考按模型能力切换：固定开启、可切换或当前模型不可用',
          '',
          '换句话说，同一段对话可以由多个模型接力完成，而不必重新开一个会话。'
        ].join('\n')
      },
      {
        id: 'demo-model-relay-3',
        role: 'user',
        content: '请用三点总结一下这种接力方式的好处。'
      },
      {
        id: 'demo-model-relay-4',
        role: 'assistant',
        modelId: 'deepseek-v4-pro',
        reasoning: '从成本、质量和可用性三个维度总结，保持每点一句话。',
        content: [
          '1. **成本可控**：简单问题用轻量模型，复杂推理再切换到更强的模型。',
          '2. **质量互补**：不同模型各有擅长领域，一条会话里可以取长补短。',
          '3. **失败可切换**：当前线路额度不足或超时时，可以换一个可用模型重试。'
        ].join('\n')
      }
    ]
  },
  {
    id: 'demo-math-mermaid',
    title: 'KaTeX 公式与 Mermaid 图表',
    subtitle: '公式排版 · 懒加载图表渲染',
    systemPreset: null,
    messages: [
      {
        id: 'demo-math-mermaid-1',
        role: 'user',
        content: '帮我展示公式排版和 Mermaid 架构图渲染效果。'
      },
      {
        id: 'demo-math-mermaid-2',
        role: 'assistant',
        modelId: 'qwen3.7-plus',
        reasoning: '先给出一个行内与块级公式，再用 Mermaid 流程图展示渲染链路。',
        content: [
          'Vento 支持 KaTeX 数学公式与懒加载 Mermaid 图表。',
          '',
          '行内公式示例：$P(\\text{hit}) = \\frac{k}{2^{192}}$，其中 $k$ 为尝试次数。',
          '',
          '块级公式：',
          '',
          '$$',
          'S = \\sum_{i=1}^{n} x_i,\\quad \\bar{x} = \\frac{1}{n}\\sum_{i=1}^{n} x_i',
          '$$',
          '',
          '下面是 Mermaid 架构图（流式生成结束后自动从源码切换为图表）：',
          '',
          '```mermaid',
          'graph LR',
          '  A[用户输入] --> B[流式路由]',
          '  B --> C[通义 / DeepSeek]',
          '  C --> D[Markdown 渲染]',
          '  D --> E[KaTeX 公式]',
          '  D --> F[Mermaid 图表]',
          '```',
          '',
          '图表在需要时才动态加载 Mermaid 运行时，首屏不会打包图表库；公式中的特殊字符也会按白名单清洗。'
        ].join('\n')
      }
    ]
  },
  {
    id: 'demo-file-preset',
    title: '本地代码文件与系统预设',
    subtitle: '代码块折叠复制 · 预设提示词',
    systemPreset: '代码审查',
    messages: [
      {
        id: 'demo-file-preset-1',
        role: 'user',
        content: [
          '我会贴一段本地工具函数，请按「代码审查」预设指出问题：',
          '',
          '```ts',
          'export function debounce(fn: (...args: any[]) => void, wait: number) {',
          '  let timer: number;',
          '  return (...args: any[]) => {',
          '    clearTimeout(timer);',
          '    timer = setTimeout(() => fn(...args), wait);',
          '  };',
          '}',
          '```'
        ].join('\n')
      },
      {
        id: 'demo-file-preset-2',
        role: 'assistant',
        modelId: 'deepseek-v4-pro',
        reasoning: '检查类型安全、this 绑定、定时器清理与取消能力。',
        content: [
          '按「代码审查」预设给出三点建议：',
          '',
          '1. **类型安全**：把 `any[]` 改为泛型 `T extends unknown[]`，让参数类型跟随原函数。',
          '2. **清理定时器**：返回的函数可以附上 `cancel()` 方法，在组件卸载或重复触发时清理。',
          '3. **保留 `this`**：使用普通函数写法时注意 `this` 绑定，或明确声明为独立函数。',
          '',
          '改写示例：',
          '',
          '```ts',
          'export function debounce<T extends unknown[]>(fn: (...args: T) => void, wait: number) {',
          '  let timer: ReturnType<typeof setTimeout> | null = null;',
          '  const debounced = (...args: T) => {',
          '    if (timer) clearTimeout(timer);',
          '    timer = setTimeout(() => fn(...args), wait);',
          '  };',
          '  debounced.cancel = () => {',
          '    if (timer) clearTimeout(timer);',
          '    timer = null;',
          '  };',
          '  return debounced;',
          '}',
          '```'
        ].join('\n')
      }
    ]
  }
];

export const DEMO_EMPTY_SESSION_TITLE = '新演示对话';

export const findDemoSession = (id: string): DemoSession | undefined =>
  DEMO_SESSIONS.find((session) => session.id === id);
