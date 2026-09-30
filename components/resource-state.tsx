import type { Resource } from "@/components/use-resource.ts";
import { LoadError } from "@/components/load-error.tsx";
import { Skeleton } from "@/components/ui.tsx";
export function ResourceState(
  { resource, label }: { resource: Resource<unknown>; label: string },
) {
  if (resource.loading) {
    return (
      <div aria-busy="true" aria-label={label}>
        <Skeleton className="h-24 w-full" />
      </div>
    );
  }
  if (resource.error) {
    return (
      <LoadError
        message={resource.error}
        status={resource.status}
        onRetry={resource.reload}
      />
    );
  }
  return null;
}
