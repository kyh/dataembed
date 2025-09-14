import { Footer } from "./_components/footer";
import { Navigation } from "./_components/navigation";

type LayoutProps = {
  children: React.ReactNode;
};

const Layout = (props: LayoutProps) => {
  return (
    <div className="bg-base-950 relative flex min-h-svh flex-col py-16 lg:py-25">
      <Navigation />
      <div className="border-base-800 mx-auto w-full max-w-6xl border-b xl:border-x">
        <main>{props.children}</main>
      </div>
      <Footer />
    </div>
  );
};

export default Layout;
