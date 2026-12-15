import { ProjectCard } from '@/components/ProjectCard';

export default async function ProjectPage({ params }: { params: Promise<{ code: string }> }) {
  const { code } = await params;
  return <ProjectCard code={decodeURIComponent(code).toUpperCase()} />;
}
