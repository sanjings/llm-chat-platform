import { useMemo } from 'react';
import ReactMarkdown, { type Components, type Options } from 'react-markdown';
import rehypeHighlight from 'rehype-highlight';
import remarkGfm from 'remark-gfm';
import remarkMath from 'remark-math';
import rehypeSanitize from 'rehype-sanitize';
import rehypeKatex from 'rehype-katex';
import 'katex/dist/katex.min.css';
import { preprocessMath } from '@/utils/mathPreprocess';
import PreBlock from './PreBlock';
import { katexSanitizeSchema } from './katexSanitizeSchema';
import './index.scss';

const remarkPlugins: NonNullable<Options['remarkPlugins']> = [remarkGfm, [remarkMath, { singleDollarTextMath: true }]];
const rehypePlugins: NonNullable<Options['rehypePlugins']> = [
  [rehypeSanitize, katexSanitizeSchema],
  [rehypeKatex, { throwOnError: false, strict: 'ignore', trust: false }],
  rehypeHighlight
];

export const Markdown = ({ children, streaming = false }: { children: string; streaming?: boolean }) => {
  const content = useMemo(() => preprocessMath(children), [children]);
  const components = useMemo<Components>(
    () => ({
      pre: (props) => <PreBlock {...props} streaming={streaming} />
    }),
    [streaming]
  );

  return (
    <div className="markdown-container">
      <ReactMarkdown remarkPlugins={remarkPlugins} rehypePlugins={rehypePlugins} components={components}>
        {content}
      </ReactMarkdown>
    </div>
  );
};

export default Markdown;
