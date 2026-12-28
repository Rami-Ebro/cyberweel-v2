import type { ReactNode } from "react";
import { CanonicalProjectCreationRouter } from "@/components/admin/canonical-project-creation-router";
import { ProjectWorkflowGuard } from "@/components/admin/project-workflow-guard";
import { ProjectCreationExperience } from "@/components/project-creation-experience";

export default function AdminPartnersLayout({ children }: { children: ReactNode }) {
  return <><ProjectWorkflowGuard /><CanonicalProjectCreationRouter />{children}<ProjectCreationExperience /></>;
}
