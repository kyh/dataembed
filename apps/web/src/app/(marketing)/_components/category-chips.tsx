"use client";

import { useId } from "react";

const CATEGORIES = [
  { label: "People", value: "people" },
  { label: "Companies", value: "companies" },
  { label: "Research Papers", value: "research" },
  { label: "Articles", value: "articles" },
  { label: "X Posts", value: "posts" },
] as const;

export type Category = (typeof CATEGORIES)[number]["value"];

interface CategoryChipsProps {
  label: string;
  value: Category;
  onChange: (category: Category) => void;
}

export const CategoryChips = ({ label, value, onChange }: CategoryChipsProps) => {
  const name = useId();

  return (
    <fieldset className="min-w-0">
      <legend className="sr-only">{label}</legend>
      <div className="flex flex-wrap gap-2">
        {CATEGORIES.map((category) => {
          const isSelected = value === category.value;
          return (
            <label
              key={category.value}
              className={`cursor-pointer rounded-full px-3 py-1.5 text-xs font-medium transition-colors ${
                isSelected
                  ? "bg-accent-600 text-white"
                  : "bg-base-800 text-base-300 hover:bg-base-700 hover:text-white"
              }`}
            >
              <input
                className="sr-only"
                type="radio"
                name={name}
                value={category.value}
                checked={isSelected}
                onChange={() => onChange(category.value)}
              />
              {category.label}
            </label>
          );
        })}
      </div>
    </fieldset>
  );
};
