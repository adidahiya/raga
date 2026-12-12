import classNames from "classnames";

interface EmptyStateProps {
  className?: string;
  description?: string;
  icon?: React.ReactNode;
  title?: string;
  children?: React.ReactNode;
}

export default function EmptyState({
  className,
  description,
  icon,
  title,
  children,
}: EmptyStateProps) {
  return (
    <div className={classNames("flex h-full w-full items-center justify-center", className)}>
      <div className="flex flex-col items-center gap-4 py-2">
        {icon}
        {title && <h4 className="text-title font-semibold text-text-primary">{title}</h4>}
        {description && <p className="text-body text-text-secondary">{description}</p>}
        {children}
      </div>
    </div>
  );
}
