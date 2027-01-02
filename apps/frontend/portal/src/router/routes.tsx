import { lazy, Suspense, type ComponentType } from 'react';
import Login from '@/views/login';
import Chat from '@/views/chat';
import Settings from '@/views/settings';
import NotFound from '@/views/error/notFound';
import { Navigate, redirect, type RouteObject } from 'react-router-dom';
import { useUserStore } from '@/store/user';

const lazyRouteElement = (loader: () => Promise<{ default: ComponentType }>) => {
  const Page = lazy(loader);
  return (
    <Suspense
      fallback={
        <div className="route-lazy-fallback" role="status">
          加载中…
        </div>
      }>
      <Page />
    </Suspense>
  );
};

const isLogin = () => !!useUserStore.getState().token;

export const staticRoutes: RouteObject[] = [
  {
    path: '/login',
    element: <Login />,
    loader: () => {
      if (isLogin()) {
        return redirect('/chat');
      }
      return null;
    }
  },
  {
    path: '/demo',
    element: lazyRouteElement(() => import('@/views/demo'))
  },
  {
    path: '/share/:token',
    element: lazyRouteElement(() => import('@/views/share'))
  },
  {
    path: '/',
    loader: () => {
      if (!isLogin()) {
        return redirect('/login');
      }
      return null;
    },
    children: [
      { index: true, element: <Navigate to="/chat" replace /> },
      {
        path: 'chat/:sessionId?',
        element: <Chat />
      },
      {
        path: 'settings',
        element: <Settings />
      },
      {
        path: 'error',
        children: [
          {
            path: 'notFound',
            element: <NotFound />
          }
        ]
      }
    ]
  },
  {
    path: '*',
    element: <Navigate to="/error/notFound" replace />
  }
];
