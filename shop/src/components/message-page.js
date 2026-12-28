/** A page that has only something to say, and a way on. */
export const MessagePage = ({ Icon, title, children, action }) => (
  <main id="main" className="wrap flex flex-1 flex-col items-center justify-center gap-3.5 py-20 text-center">
    <Icon aria-hidden="true" className="size-12 text-line-strong" strokeWidth={1.5} />
    <h1 className="text-[22px] leading-7 font-bold tracking-[-0.018em]">{title}</h1>
    <p className="max-w-95 text-base leading-6 text-quiet">{children}</p>
    {action}
  </main>
);
