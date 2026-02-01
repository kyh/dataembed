"use client";

const CATEGORIES = [
  { value: "people", label: "People" },
  { value: "companies", label: "Companies" },
  { value: "research", label: "Research Papers" },
  { value: "articles", label: "Articles" },
  { value: "posts", label: "X Posts" },
] as const;

export type Category = (typeof CATEGORIES)[number]["value"];

type CategoryChipsProps = {
  value: Category;
  onChange: (category: Category) => void;
};

export const CategoryChips = ({ value, onChange }: CategoryChipsProps) => {
  return (
    <div className="flex flex-wrap gap-2">
      {CATEGORIES.map((category) => {
        const isSelected = value === category.value;
        return (
          <button
            key={category.value}
            type="button"
            onClick={() => onChange(category.value)}
            className={`rounded-full px-3 py-1.5 text-xs font-medium transition-colors ${
              isSelected
                ? "bg-accent-600 text-white"
                : "bg-base-800 text-base-300 hover:bg-base-700 hover:text-white"
            }`}
          >
            {category.label}
          </button>
        );
      })}
    </div>
  );
};

export const CATEGORY_COLUMNS: Record<Category, string[]> = {
  people: ["Name", "Position", "Company", "URL"],
  companies: ["Name", "Description", "URL", "Industry"],
  research: ["Title", "Authors", "Abstract", "URL"],
  articles: ["Title", "Source", "Summary", "URL"],
  posts: ["Author", "Content", "URL", "Date"],
};
