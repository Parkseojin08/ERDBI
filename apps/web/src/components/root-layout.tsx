import { Outlet } from "@tanstack/react-router";

/** 모든 화면의 바깥 틀. */
export function RootLayout() {
  return (
    <div className="app">
      <header className="app-header">
        <span className="app-title">ERBDI 장비 대여권</span>
      </header>
      <main className="app-main">
        <Outlet />
      </main>
    </div>
  );
}
