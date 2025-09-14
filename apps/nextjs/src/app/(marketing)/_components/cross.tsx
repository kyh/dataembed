import React from "react";

type CrossProps = {
  className?: string;
} & React.HTMLAttributes<HTMLDivElement>;

export const Cross = ({ className = "", ...rest }: CrossProps) => {
  return (
    <div
      {...rest}
      aria-hidden="true"
      className={`pointer-events-none absolute hidden size-5 items-center justify-center lg:flex ${className}`}
    >
      <div className="absolute h-[0.1px] w-full bg-white"></div>
      <div className="absolute h-full w-[0.1px] bg-white"></div>
    </div>
  );
};
