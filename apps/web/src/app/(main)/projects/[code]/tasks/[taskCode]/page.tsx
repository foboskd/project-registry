import { ProjectCard } from '@/components/ProjectCard';

export default async function TaskPage({
  params,
}: {
  params: Promise<{ code: string; taskCode: string }>;
}) {
  const { code, taskCode } = await params;
  return (
    <ProjectCard
      code={decodeURIComponent(code).toUpperCase()}
      openTask={decodeURIComponent(taskCode).toUpperCase()}
    />
  );
}
