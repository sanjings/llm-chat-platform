export type MermaidStatus = 'idle' | 'loading' | 'ready' | 'syntax-error' | 'load-failed';
export type MermaidView = 'chart' | 'code';

export const resolveMermaidDisplay = ({
  streaming,
  status,
  view,
  svg
}: {
  streaming: boolean;
  status: MermaidStatus;
  view: MermaidView;
  svg: string;
}) => {
  const effectiveStatus: MermaidStatus = streaming ? 'idle' : status;
  const errorState = effectiveStatus === 'syntax-error' || effectiveStatus === 'load-failed';
  const activeView: MermaidView = streaming || errorState ? 'code' : view;
  const showChart = !streaming && effectiveStatus === 'ready' && activeView === 'chart' && Boolean(svg);
  const showChartLoading = !streaming && !errorState && activeView === 'chart' && effectiveStatus !== 'ready';
  return {
    effectiveStatus,
    errorState,
    activeView,
    showChart,
    showChartLoading,
    chartDisabled: streaming || errorState
  };
};
