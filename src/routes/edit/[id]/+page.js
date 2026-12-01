import { error } from '@sveltejs/kit';
import { getProject } from '$lib/store.js';

export async function load({ params }) {
  const project = await getProject(params.id);
  if (!project) error(404, 'Project not found on this device');
  return { project };
}
