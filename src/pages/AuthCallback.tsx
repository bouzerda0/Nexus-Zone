import { useEffect } from "react";
import { useNavigate, useSearchParams } from "react-router";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";
import { DEFAULT_AUTH_REDIRECT } from "@/lib/navigation";

export default function AuthCallback() {
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();

  useEffect(() => {
    const token = searchParams.get("token");

    if (token) {
      localStorage.setItem("jwt", token);
      toast.success("Successfully authenticated!");
      window.location.replace(DEFAULT_AUTH_REDIRECT); 
    } else {
      toast.error("Authentication failed. No token received.");
      navigate("/login", { replace: true });
    }
  }, [searchParams, navigate]);

  return (
    <div className="min-h-screen flex flex-col items-center justify-center bg-background">
      <Loader2 className="w-10 h-10 animate-spin text-primary mb-4" />
      <p className="text-muted-foreground font-medium">Completing authentication...</p>
    </div>
  );
}
