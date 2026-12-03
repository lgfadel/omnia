"use client";

import { useState, useEffect } from 'react';
import { useParams, useRouter } from 'next/navigation';
import Link from 'next/link';
import { Layout } from '@/components/layout/Layout';
import { BreadcrumbOmnia } from '@/components/ui/breadcrumb-omnia';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { PriorityBadge } from '@/components/ui/priority-badge';
import { TicketCommentsList } from '@/components/tickets/TicketCommentsList';
import { TicketCommentInput } from '@/components/tickets/TicketCommentInput';
import { TicketAttachmentsList } from '@/components/tickets/TicketAttachmentsList';
import { TicketFileUploader } from '@/components/tickets/TicketFileUploader';
import { useTarefasStore } from '@/stores/tarefas.store';
import { useTarefaStatusStore } from '@/stores/tarefaStatus.store';
import { useTagsStore } from '@/stores/tags.store';
import { Tarefa } from '@/repositories/tarefasRepo.supabase';
import { Edit, Trash2, Calendar, User, Tag, Repeat } from 'lucide-react';
import { toast } from '@/components/ui/use-toast';
import { format } from 'date-fns';
import { ptBR } from 'date-fns/locale';
import { logger } from '@/lib/logging';

export default function TicketDetail() {
  const params = useParams<{ id: string }>();
  const id = params?.id;
  const router = useRouter();
  const [ticket, setTicket] = useState<Tarefa | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshKey, setRefreshKey] = useState(0);
  
  const { getTarefaById, deleteTarefa } = useTarefasStore();
  const { statuses, loadStatuses } = useTarefaStatusStore();
  const { tags, loadTags } = useTagsStore();
  

  useEffect(() => {
    loadStatuses();
    loadTags();
  }, [loadStatuses, loadTags]);

  useEffect(() => {
    const loadTicket = async () => {
      if (!id) return;
      
      setLoading(true);
      try {
        const ticketData = await getTarefaById(id);
        setTicket(ticketData);
      } catch (error) {
        logger.error('Erro ao carregar ticket:', error);
        toast({
          title: 'Erro ao carregar ticket',
          description: 'Não foi possível carregar os dados do ticket.',
          variant: 'destructive',
        });
      } finally {
        setLoading(false);
      }
    };

    loadTicket();
  }, [id, getTarefaById, refreshKey]);

  const handleDelete = async () => {
    if (!ticket || !confirm('Tem certeza que deseja deletar este ticket?')) return;

    try {
      await deleteTarefa(ticket.id);
      toast({
        title: 'Ticket deletado',
        description: 'O ticket foi deletado com sucesso.',
      });
      router.push('/tarefas');
    } catch (error) {
      logger.error('Erro ao deletar ticket:', error);
      toast({
        title: 'Erro ao deletar ticket',
        description: 'Não foi possível deletar o ticket.',
        variant: 'destructive',
      });
    }
  };

  const handleRefresh = () => {
    setRefreshKey(prev => prev + 1);
  };

  const getStatusById = (statusId: string) => {
    return statuses.find(s => s.id === statusId);
  };

  if (loading) {
    return (
      <Layout>
        <div className="container mx-auto py-8">
          <div className="text-center">Carregando ticket...</div>
        </div>
      </Layout>
    );
  }

  if (!ticket) {
    return (
      <Layout>
        <div className="container mx-auto py-8">
          <div className="text-center space-y-4">
            <p className="text-muted-foreground">Ticket não encontrado</p>
            <Button onClick={() => router.push('/tarefas')}>
              Voltar para Tickets
            </Button>
          </div>
        </div>
      </Layout>
    );
  }

  const status = getStatusById(ticket.statusId);
  const recurrenceFrequencyLabel = {
    DAILY: 'Diária',
    WEEKLY: 'Semanal',
    MONTHLY: 'Mensal',
  } as const;

  return (
    <Layout>
      <div className="min-w-0 space-y-6">
        <BreadcrumbOmnia 
          items={[
            { label: "Início", href: "/" },
            { label: "Tarefas", href: "/tarefas" },
            { label: ticket.title }
          ]}
        />
        
        <header className="flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0 space-y-1">
            <div className="flex flex-wrap items-center gap-3">
              {ticket.ticketId != null && (
                <span className="text-sm font-mono bg-muted px-2 py-1 rounded">
                  #{ticket.ticketId}
                </span>
              )}
              <h1 className="break-words text-2xl font-semibold tracking-tight sm:text-3xl">{ticket.title}</h1>
            </div>
            <p className="text-muted-foreground">
              Criado em {format(ticket.createdAt, "d 'de' MMMM 'de' yyyy", { locale: ptBR })}
            </p>
          </div>
          <div className="flex gap-2">
            <Button asChild>
              <Link href={`/tarefas/${ticket.id}/edit`}>
                <Edit aria-hidden="true" />
                Editar
              </Link>
            </Button>
            <Button 
              variant="outline"
              onClick={handleDelete}
              className="border-destructive/80 text-destructive hover:bg-destructive/5"
            >
              <Trash2 aria-hidden="true" />
              Deletar
            </Button>
          </div>
        </header>

        <Tabs defaultValue="resumo" className="space-y-6">
          <TabsList aria-label="Seções da tarefa">
            <TabsTrigger value="resumo">Resumo</TabsTrigger>
            <TabsTrigger value="anexos">
              Anexos ({ticket.attachmentCount || 0})
            </TabsTrigger>
          </TabsList>

          <TabsContent value="resumo">
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
              <div className="lg:col-span-2 space-y-6">
                <Card>
                  <CardHeader divided>
                    <CardTitle className="text-lg">Descrição</CardTitle>
                  </CardHeader>
                  <CardContent>
                    {ticket.description ? (
                      <p className="whitespace-pre-wrap">{ticket.description}</p>
                    ) : (
                      <p className="text-muted-foreground italic">Nenhuma descrição fornecida</p>
                    )}
                  </CardContent>
                </Card>

                <Card>
                  <CardHeader divided>
                    <CardTitle className="text-lg">Comentários ({ticket.commentCount})</CardTitle>
                  </CardHeader>
                  <CardContent className="space-y-4">
                    <TicketCommentInput 
                      ticketId={ticket.id}
                      onCommentAdded={handleRefresh}
                    />
                    <TicketCommentsList 
                      key={refreshKey}
                      ticketId={ticket.id}
                      onCommentsChange={handleRefresh}
                    />
                  </CardContent>
                </Card>
              </div>

              <div className="space-y-6">
                <Card>
                  <CardHeader divided>
                    <CardTitle className="text-lg">Detalhes</CardTitle>
                  </CardHeader>
                  <CardContent className="space-y-4">
                    <div className="space-y-2">
                      <div className="text-sm font-medium">Status</div>
                      {status && (
                        <Badge 
                          className="text-white font-medium"
                          style={{ backgroundColor: status.color }}
                        >
                          {status.name}
                        </Badge>
                      )}
                    </div>

                    <div className="space-y-2">
                      <div className="text-sm font-medium">Prioridade</div>
                      <PriorityBadge priority={ticket.priority} />
                    </div>

                    {ticket.recurrence && (
                      <div className="space-y-2">
                        <div className="text-sm font-medium flex items-center gap-2">
                          <Repeat className="h-4 w-4" />
                          Recorrência
                        </div>
                        <div className="space-y-1 text-sm">
                          <Badge variant="outline">
                            {recurrenceFrequencyLabel[ticket.recurrence.frequency]} a cada {ticket.recurrence.interval}
                          </Badge>
                          {ticket.recurrenceOccurrence && (
                            <p className="text-muted-foreground">Ocorrência #{ticket.recurrenceOccurrence}</p>
                          )}
                          {ticket.recurrence.nextOccurrenceDate && ticket.recurrence.isActive && (
                            <p className="text-muted-foreground">
                              Próxima em {format(ticket.recurrence.nextOccurrenceDate, "dd/MM/yyyy", { locale: ptBR })}
                            </p>
                          )}
                          {!ticket.recurrence.isActive && (
                            <p className="text-muted-foreground">Série sem próximas ocorrências.</p>
                          )}
                        </div>
                      </div>
                    )}

                    {ticket.dueDate && (
                      <div className="space-y-2">
                        <div className="text-sm font-medium flex items-center gap-2">
                          <Calendar className="h-4 w-4" />
                          Vencimento
                        </div>
                        <p className="text-sm">
                          {format(ticket.dueDate, "d 'de' MMMM 'de' yyyy", { locale: ptBR })}
                        </p>
                      </div>
                    )}

                    {ticket.ticketOcta && (
                      <div className="space-y-2">
                        <div className="text-sm font-medium">Ticket</div>
                        <p className="text-sm font-mono bg-muted px-2 py-1 rounded">
                          {ticket.ticketOcta}
                        </p>
                      </div>
                    )}

                    {ticket.assignedTo && (
                      <div className="space-y-2">
                        <div className="text-sm font-medium flex items-center gap-2">
                          <User className="h-4 w-4" />
                          Responsável
                        </div>
                        <div className="flex items-center gap-2">
                          <div
                            className="w-6 h-6 rounded-full flex items-center justify-center text-xs font-medium text-white"
                            style={{ backgroundColor: ticket.assignedTo.color }}
                          >
                            {ticket.assignedTo.name.charAt(0).toUpperCase()}
                          </div>
                          <span className="text-sm">{ticket.assignedTo.name}</span>
                        </div>
                      </div>
                    )}


                    {ticket.tags && ticket.tags.length > 0 && (
                      <div className="space-y-2">
                        <div className="text-sm font-medium flex items-center gap-2">
                          <Tag className="h-4 w-4" />
                          Tags
                        </div>
                        <div className="flex flex-wrap gap-1">
                          {ticket.tags.map((tagName) => {
                            const tagData = tags.find(t => t.name === tagName)
                            return (
                              <Badge 
                                key={tagName} 
                                style={{ 
                                  backgroundColor: tagData?.color || '#6366f1', 
                                  color: 'white' 
                                }}
                                className="border-none text-xs"
                              >
                                {tagName}
                              </Badge>
                            )
                          })}
                        </div>
                      </div>
                    )}
                  </CardContent>
                </Card>
              </div>
            </div>
          </TabsContent>

          <TabsContent value="anexos">
            <div className="space-y-6">
              <Card>
                <CardHeader divided>
                  <CardTitle className="text-lg">Adicionar Anexos</CardTitle>
                </CardHeader>
                <CardContent>
                  <TicketFileUploader 
                    ticketId={ticket.id} 
                    onFileUploaded={handleRefresh}
                  />
                </CardContent>
              </Card>
              
              <Card>
                <CardHeader divided>
                  <CardTitle className="text-lg">Anexos da Tarefa</CardTitle>
                </CardHeader>
                <CardContent>
                  <TicketAttachmentsList ticketId={ticket.id} />
                </CardContent>
              </Card>
            </div>
          </TabsContent>
        </Tabs>
      </div>
    </Layout>
  );
}
