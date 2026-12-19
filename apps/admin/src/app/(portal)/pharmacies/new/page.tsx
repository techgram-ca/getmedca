import { PageHeader } from "@getmed/ui";
import { PharmacyForm } from "@/components/pharmacy-form";

export default function NewPharmacyPage() {
  return (
    <div className="max-w-2xl">
      <PageHeader
        title="Add a pharmacy"
        description="For a pharmacy that cannot sign itself up — nobody can open the inbox, or they are being onboarded over the phone. This creates the login only; they sign in and go through the same onboarding as everyone else, and it still comes back here for approval."
      />
      <PharmacyForm />
    </div>
  );
}
