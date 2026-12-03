import { useState, useEffect } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import * as z from "zod";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { StatusSelect } from "./StatusSelect";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Separator } from "@/components/ui/separator";
import { Badge } from "@/components/ui/badge";
import { X, Plus } from "lucide-react";
import { Ata, UserRef } from "@/data/types";
import { useAtasStore } from "@/stores/atas.store";
import { useTagsStore } from "@/stores/tags.store";
import { useCondominiumStore } from "@/stores/condominiums.store";
import { atasRepoSupabase } from "@/repositories/atasRepo.supabase";
import { TagInput } from "./TagInput";
import { QuickCondominiumDialog } from "@/components/condominiums/QuickCondominiumDialog";
import { CondominiumSelect } from "@/components/condominiums/CondominiumSelect";
import { logger } from '../../lib/logging';
import { useToast } from "@/hooks/use-toast";

const ataSchema = z.object({
  title: z.string().min(1, "Título é obrigatório"),
  description: z.string().optional(),
  meetingDate: z.string().optional(),
  secretaryId: z.string().optional(),
  responsibleId: z.string().optional(),
  statusId: z.string().min(1, "Status é obrigatório"),
  condominiumId: z.string().optional(),
  ticket: z.string().optional(),
  tags: z.string().optional()
});
type AtaFormData = z.infer<typeof ataSchema>;
interface AtaFormProps {
  ata?: Ata;
  onSubmit: (data: Omit<AtaFormData, 'tags'> & {
    tags: string[];
  }) => void;
  onCancel: () => void;
  loading?: boolean;
}
export function AtaForm({
  ata,
  onSubmit,
  onCancel,
  loading
}: AtaFormProps) {
  const {
    statuses
  } = useAtasStore();
  const notStartedStatus = statuses.find(status => status.workflowKey === "not_started");
  const { loadTags } = useTagsStore();
  const {
    condominiums,
    loadCondominiums,
    error: condominiumsError,
    clearError: clearCondominiumsError,
  } = useCondominiumStore();
  const { toast } = useToast();
  const [users, setUsers] = useState<UserRef[]>([]);
  const [tags, setTags] = useState<string[]>(ata?.tags || []);
  const [showQuickCondominiumDialog, setShowQuickCondominiumDialog] = useState(false);

  useEffect(() => {
    const loadData = async () => {
      const results = await Promise.allSettled([
        atasRepoSupabase.getUsers(),
        loadTags(),
      ]);

      const usersResult = results[0];
      if (usersResult.status === "fulfilled") {
        setUsers(usersResult.value);
      } else {
        logger.error("Erro ao carregar usuários:", usersResult.reason);
      }
    };

    loadData();
    loadCondominiums();
  }, [loadTags, loadCondominiums]);

  useEffect(() => {
    if (!condominiumsError) return;

    toast({
      title: "Erro ao carregar condomínios",
      description: condominiumsError,
      variant: "destructive",
    });
    clearCondominiumsError();
  }, [condominiumsError, toast, clearCondominiumsError]);
  const {
    register,
    handleSubmit,
    setValue,
    watch,
    formState: {
      errors
    }
  } = useForm<AtaFormData>({
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    resolver: zodResolver(ataSchema as any),
    defaultValues: {
      title: ata?.title || "",
      description: ata?.description || "",
      meetingDate: ata?.meetingDate || "",
      secretaryId: ata?.secretary?.id || "",
      responsibleId: ata?.responsible?.id || "",
      statusId: ata?.statusId || notStartedStatus?.id || statuses.find(s => s.isDefault)?.id || "",
      condominiumId: ata?.condominiumId || "",
      ticket: ata?.ticket || "",
      tags: ""
    }
  });

  const statusId = watch("statusId");

  useEffect(() => {
    if (!ata && notStartedStatus && statusId !== notStartedStatus.id) {
      setValue("statusId", notStartedStatus.id, { shouldValidate: true });
    }
  }, [ata, notStartedStatus, setValue, statusId]);

  const handleCondominiumCreated = (condominiumId: string) => {
    // Recarrega a lista de condomínios
    loadCondominiums();
    // Seleciona o condomínio recém-criado
    setValue("condominiumId", condominiumId);
  };

  const onFormSubmit = (data: AtaFormData) => {
    onSubmit({
      ...data,
      tags
    });
  };
  return (
     <>
       <Card className="w-full max-w-4xl mx-auto">
      <CardHeader divided>
        <CardTitle className="text-lg">{ata ? 'Editar Ata' : 'Nova Ata'}</CardTitle>
      </CardHeader>
      <CardContent>
        <form onSubmit={handleSubmit(onFormSubmit)} className="space-y-6">
          {/* Informações Básicas */}
          <div className="space-y-4">
            <h3 className="text-lg font-medium">Informações Básicas</h3>
            
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="space-y-2">
                <Label htmlFor="title">Título *</Label>
                <Input id="title" {...register("title")} placeholder="Ex: Assembleia Ordinária — Bloco A" />
                {errors.title && <p className="text-sm text-destructive">{errors.title.message}</p>}
              </div>

              <div className="space-y-2">
                <Label htmlFor="meetingDate">Data da Assembleia</Label>
                <Input id="meetingDate" type="date" {...register("meetingDate")} />
              </div>
            </div>

            
          </div>

          <Separator />

          {/* Responsabilidades */}
          <div className="space-y-4">
            <h3 className="text-lg font-medium">Responsabilidades</h3>
            
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="space-y-2">
                <Label>Secretário</Label>
                <Select onValueChange={value => setValue("secretaryId", value)} defaultValue={watch("secretaryId")}>
                  <SelectTrigger>
                    <SelectValue placeholder="Selecione o secretário" />
                  </SelectTrigger>
                  <SelectContent>
                    {users.filter(user => 
                      user.roles.includes('SECRETARIO') || user.roles.includes('ADMIN')
                    ).map(user => (
                      <SelectItem key={user.id} value={user.id}>
                        {user.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              <div className="space-y-2">
                <Label>Responsável</Label>
                <Select onValueChange={value => setValue("responsibleId", value)} defaultValue={watch("responsibleId")}>
                  <SelectTrigger>
                    <SelectValue placeholder="Selecione o responsável" />
                  </SelectTrigger>
                  <SelectContent>
                    {users.map(user => (
                      <SelectItem key={user.id} value={user.id}>
                        {user.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>
          </div>

          <Separator />

          {/* Status e Classificação */}
          <div className="space-y-4">
            <h3 className="text-lg font-medium">Status e Classificação</h3>
            
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="space-y-2">
                <Label>Status *</Label>
                {ata ? (
                  <StatusSelect statuses={statuses} value={statusId} onValueChange={value => setValue("statusId", value)} className="w-full" />
                ) : (
                  <div className="flex h-10 items-center gap-2">
                    {notStartedStatus ? (
                      <>
                        <Badge
                          variant="secondary"
                          style={{ backgroundColor: `${notStartedStatus.color}20`, color: notStartedStatus.color }}
                          className="border-0"
                        >
                          {notStartedStatus.name}
                        </Badge>
                        <span className="text-sm text-muted-foreground">Automático</span>
                      </>
                    ) : (
                      <span className="text-sm text-muted-foreground">Carregando status inicial...</span>
                    )}
                  </div>
                )}
                {errors.statusId && <p className="text-sm text-destructive">{errors.statusId.message}</p>}
              </div>

              <div className="space-y-2">
                <Label>Condomínio</Label>
                <div className="flex gap-2">
                  <div className="flex-1">
                    <CondominiumSelect
                      condominiums={condominiums}
                      value={watch("condominiumId")}
                      onValueChange={(value) => setValue("condominiumId", value)}
                      placeholder="Selecione o condomínio"
                    />
                  </div>
                  <Button
                    type="button"
                    variant="outline"
                    size="icon"
                    onClick={() => setShowQuickCondominiumDialog(true)}
                    title="Cadastrar novo condomínio"
                  >
                    <Plus className="h-4 w-4" />
                  </Button>
                </div>
              </div>
            </div>
          </div>

          <Separator />

          {/* Ticket */}
          <div className="space-y-4">
            <h3 className="text-lg font-medium">Informações Adicionais</h3>
            
            <div className="space-y-2">
              <Label htmlFor="ticket">Ticket/Código</Label>
              <Input id="ticket" {...register("ticket")} placeholder="Ex: TCK-12345" />
            </div>
          </div>

          <Separator />

          {/* Tags */}
          <div className="space-y-4">
            <h3 className="text-lg font-medium">Tags</h3>
            <TagInput 
              tags={tags} 
              onTagsChange={setTags} 
            />
          </div>

          <Separator />

          {/* Ações */}
          <div className="flex gap-4 justify-end">
            <Button type="button" variant="outline" onClick={onCancel} disabled={loading}>
              Cancelar
            </Button>
            <Button type="submit" disabled={loading || (!ata && !notStartedStatus)}>
              {loading ? "Salvando..." : ata ? "Atualizar" : "Criar Ata"}
            </Button>
          </div>
        </form>
      </CardContent>
    </Card>

    <QuickCondominiumDialog
      open={showQuickCondominiumDialog}
      onOpenChange={setShowQuickCondominiumDialog}
      onCondominiumCreated={handleCondominiumCreated}
    />
    </>
  );
}
