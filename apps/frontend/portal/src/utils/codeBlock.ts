/** 从 code 元素 className 中提取语言标识（兼容 c++、c#、objective-c、tsx 等）。 */
export const extractCodeLanguage = (className?: string): string => {
  if (!className) return 'text';
  const match = /language-([^\s]+)/i.exec(className);
  const raw = match?.[1]?.trim().toLowerCase();
  return raw || 'text';
};

/** 将文本复制到剪贴板，优先使用 Clipboard API，不支持时降级到 textarea 复制。 */
export const copyTextToClipboard = async (text: string): Promise<boolean> => {
  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // 某些非安全上下文或权限受限环境会拒绝 writeText，降级到 execCommand。
    }
  }

  if (typeof document === 'undefined') return false;
  const textarea = document.createElement('textarea');
  textarea.value = text;
  textarea.setAttribute('readonly', 'true');
  textarea.style.position = 'fixed';
  textarea.style.opacity = '0';
  textarea.style.pointerEvents = 'none';
  document.body.appendChild(textarea);
  textarea.select();
  try {
    return document.execCommand('copy');
  } catch {
    return false;
  } finally {
    document.body.removeChild(textarea);
  }
};
