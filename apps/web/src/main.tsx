import { QueryClientProvider } from "@tanstack/react-query";
import { RouterProvider } from "@tanstack/react-router";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { WagmiProvider } from "wagmi";
import { queryClient } from "./lib/query-client.ts";
import { router } from "./router.tsx";
import { walletConfig } from "./wallet/config.ts";
import "./styles.css";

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
