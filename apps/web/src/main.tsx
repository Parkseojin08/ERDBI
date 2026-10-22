import { QueryClientProvider } from "@tanstack/react-query";
import { RouterProvider } from "@tanstack/react-router";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { WagmiProvider } from "wagmi";
import { clearSession, handleAccountWithdrawn } from "./features/auth/session.ts";
import { api } from "./lib/api-client.ts";
import { queryClient } from "./lib/query-client.ts";
import { router } from "./router.tsx";
import { walletConfig } from "./wallet/config.ts";
import "./styles.css";

// 갱신까지 실패해 로그인이 풀리면 로그인 상태를 비운다. 화면은 로그인 화면으로 돌아간다.
api.setSessionExpiredHandler(clearSession);
// 탈퇴한 계정이라는 응답을 받으면 로그아웃 상태로 돌리고 복구 방법을 안내한다.
api.setAccountWithdrawnHandler(handleAccountWithdrawn);

const container = document.getElementById("root");
if (!container) {
  throw new Error("#root 요소가 없다");
}

createRoot(container).render(
  <StrictMode>
    <WagmiProvider config={walletConfig}>
      <QueryClientProvider client={queryClient}>
        <RouterProvider router={router} />
      </QueryClientProvider>
    </WagmiProvider>
  </StrictMode>,
);
