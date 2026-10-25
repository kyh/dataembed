import { Footer } from "./_components/footer";
import { Header } from "./_components/header";

interface LayoutProps {
  children: React.ReactNode;
}

// The landing page is designed dark whatever the viewer's app theme: `dark` scopes `dark:` here.
const Layout = (props: LayoutProps) => (
  <div className="dark bg-base-950 relative flex min-h-svh flex-col py-16 text-white lg:py-25">
    <Header />
    <div className="border-base-800 mx-auto w-full max-w-6xl border-b xl:border-x">
      <main>{props.children}</main>
    </div>
    <Footer />
  </div>
);

export default Layout;
