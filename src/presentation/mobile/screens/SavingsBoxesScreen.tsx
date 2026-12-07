/**
 * SavingsBoxesScreen.tsx: caixinhas como metas de economia.
 *
 * - Cada caixinha tem nome, meta e o valor que o usuário diz ter guardado.
 * - Nada aqui movimenta dinheiro nem rende juros: o saldo da conta não muda.
 *   A tela deixa isso explícito.
 * - Os dados ficam em `users/{uid}/savings_boxes`, pelo BFF.
 */

import React, { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import type { MobileSavingsBox, NexoBffApiDataSource } from '../../../data';

interface SavingsBoxesScreenProps {
  readonly bffClient: NexoBffApiDataSource;
  readonly onBack: () => void;
}

interface Draft {
  readonly id: string | null;
  readonly name: string;
  readonly target: string;
  readonly saved: string;
}

const EMPTY_DRAFT: Draft = { id: null, name: '', target: '', saved: '' };

const formatCurrency = (value: number): string =>
  new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(value);

/** "1.234,56" ou "1234.56" para número. `null` se inválido. */
function parseMoney(text: string): number | null {
  const cleaned = text.trim().replace(/[R$\s]/g, '');
  if (!cleaned) return null;
  const normalized = cleaned.includes(',')
    ? cleaned.replace(/\./g, '').replace(',', '.')
    : cleaned;
  const value = Number(normalized);
  return Number.isFinite(value) && value >= 0 ? Math.round(value * 100) / 100 : null;
}

const toText = (value: number): string => value.toFixed(2).replace('.', ',');

export const SavingsBoxesScreen: React.FC<SavingsBoxesScreenProps> = ({ bffClient, onBack }) => {
  const [boxes, setBoxes] = useState<readonly MobileSavingsBox[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [isSaving, setIsSaving] = useState(false);

  const load = useCallback(async () => {
    const result = await bffClient.fetchSavingsBoxes();
    if (result.isRight()) {
      setBoxes(result.value);
      setError(null);
    } else {
      setError(result.value.message);
    }
  }, [bffClient]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleSave = async () => {
    if (!draft || isSaving) return;
    const target = parseMoney(draft.target);
    const saved = draft.saved.trim() ? parseMoney(draft.saved) : 0;
    if (draft.name.trim().length < 2) {
      Alert.alert('Nome curto', 'Dê um nome com pelo menos 2 letras.');
      return;
    }
    if (target === null || target < 1 || saved === null) {
      Alert.alert('Valor inválido', 'Informe a meta (a partir de R$ 1,00) e o valor guardado.');
      return;
    }
    setIsSaving(true);
    const result = await bffClient.saveSavingsBox({
      id: draft.id,
      name: draft.name.trim(),
      targetBrl: target,
      savedBrl: saved,
    });
    setIsSaving(false);
    if (result.isLeft()) {
      Alert.alert('Caixinha não salva', result.value.message);
      return;
    }
    setDraft(null);
    void load();
  };

  const handleDelete = (box: MobileSavingsBox) => {
    Alert.alert('Apagar caixinha', `Apagar "${box.name}"? Isso não mexe no seu saldo.`, [
      { text: 'Cancelar', style: 'cancel' },
      {
        text: 'Apagar',
        style: 'destructive',
        onPress: () => {
          void bffClient.deleteSavingsBox(box.id).then((result) => {
            if (result.isLeft()) Alert.alert('Não foi possível apagar', result.value.message);
            else void load();
          });
        },
      },
    ]);
  };

  return (
    <SafeAreaView style={styles.container}>
      <View style={styles.topBar}>
        <TouchableOpacity onPress={onBack} style={styles.backButton}>
          <Text style={styles.backButtonText}>← Voltar</Text>
        </TouchableOpacity>
        <Text style={styles.topBarTitle}>Caixinhas</Text>
        <TouchableOpacity
          onPress={() => setDraft(EMPTY_DRAFT)}
          style={styles.addButton}
          disabled={draft !== null}
        >
          <Text style={styles.backButtonText}>+ Nova</Text>
        </TouchableOpacity>
      </View>

      <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        <View style={styles.noticeCard}>
          <Text style={styles.noticeText}>
            Caixinhas são metas para acompanhar o quanto você já separou. Elas não
            movem dinheiro e não rendem juros: o saldo da conta continua o mesmo.
          </Text>
        </View>

        {draft && (
          <View style={styles.formCard}>
            <Text style={styles.formTitle}>{draft.id ? 'Editar caixinha' : 'Nova caixinha'}</Text>
            <TextInput
              style={styles.input}
              placeholder="Nome (ex.: Reserva de emergência)"
              placeholderTextColor="#6b7280"
              value={draft.name}
              onChangeText={(name) => setDraft({ ...draft, name })}
              maxLength={40}
            />
            <TextInput
              style={styles.input}
              placeholder="Meta em R$"
              placeholderTextColor="#6b7280"
              value={draft.target}
              onChangeText={(target) => setDraft({ ...draft, target })}
              keyboardType="decimal-pad"
              maxLength={14}
            />
            <TextInput
              style={styles.input}
              placeholder="Já guardado em R$"
              placeholderTextColor="#6b7280"
              value={draft.saved}
              onChangeText={(saved) => setDraft({ ...draft, saved })}
              keyboardType="decimal-pad"
              maxLength={14}
            />
            <View style={styles.formActions}>
              <TouchableOpacity style={styles.cancelButton} onPress={() => setDraft(null)}>
                <Text style={styles.cancelText}>Cancelar</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.saveButton, isSaving && { opacity: 0.5 }]}
                onPress={() => void handleSave()}
                disabled={isSaving}
              >
                {isSaving ? (
                  <ActivityIndicator color="#ffffff" />
                ) : (
                  <Text style={styles.saveText}>Salvar</Text>
                )}
              </TouchableOpacity>
            </View>
          </View>
        )}

        {boxes === null && !error && <ActivityIndicator color="#ff5500" />}
        {error && <Text style={styles.errorText}>{error}</Text>}
        {boxes?.length === 0 && !draft && (
          <Text style={styles.emptyText}>Nenhuma caixinha ainda. Toque em "+ Nova".</Text>
        )}

        {boxes?.map((box) => {
          const ratio = box.targetBrl > 0 ? Math.min(1, box.savedBrl / box.targetBrl) : 0;
          return (
            <View key={box.id} style={styles.boxCard}>
              <View style={styles.boxHeader}>
                <Text style={styles.boxName}>{box.name}</Text>
                <Text style={styles.boxPercent}>{Math.round(ratio * 100)}%</Text>
              </View>
              <View style={styles.progressTrack}>
                <View style={[styles.progressFill, { width: `${Math.round(ratio * 100)}%` }]} />
              </View>
              <Text style={styles.boxAmounts}>
                {formatCurrency(box.savedBrl)} de {formatCurrency(box.targetBrl)}
              </Text>
              <View style={styles.boxActions}>
                <TouchableOpacity
                  onPress={() =>
                    setDraft({
                      id: box.id,
                      name: box.name,
                      target: toText(box.targetBrl),
                      saved: toText(box.savedBrl),
                    })
                  }
                >
                  <Text style={styles.editText}>Atualizar valor</Text>
                </TouchableOpacity>
                <TouchableOpacity onPress={() => handleDelete(box)}>
                  <Text style={styles.deleteText}>Apagar</Text>
                </TouchableOpacity>
              </View>
            </View>
          );
        })}
      </ScrollView>
    </SafeAreaView>
  );
};

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#0b0c0e' },
  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 14,
    borderBottomWidth: 1,
    borderBottomColor: '#1a1d24',
  },
  backButton: { paddingVertical: 6, paddingHorizontal: 8 },
  addButton: { paddingVertical: 6, paddingHorizontal: 8, width: 70, alignItems: 'flex-end' },
  backButtonText: { color: '#ff5500', fontSize: 14, fontWeight: '600' },
  topBarTitle: { color: '#ffffff', fontSize: 15, fontWeight: '700' },
  content: { padding: 16, gap: 12, paddingBottom: 40 },
  noticeCard: {
    backgroundColor: '#12141a',
    borderWidth: 1,
    borderColor: '#1d212b',
    borderRadius: 14,
    padding: 14,
  },
  noticeText: { color: '#8e929a', fontSize: 12, lineHeight: 18 },
  formCard: {
    backgroundColor: '#12141a',
    borderWidth: 1,
    borderColor: '#ff5500',
    borderRadius: 16,
    padding: 16,
    gap: 10,
  },
  formTitle: { color: '#ffffff', fontSize: 15, fontWeight: '700' },
  input: {
    backgroundColor: '#181b24',
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 11,
    color: '#ffffff',
    fontSize: 14,
  },
  formActions: { flexDirection: 'row', gap: 10, marginTop: 4 },
  cancelButton: {
    flex: 1,
    borderWidth: 1,
    borderColor: '#2a2f3c',
    borderRadius: 12,
    paddingVertical: 12,
    alignItems: 'center',
  },
  cancelText: { color: '#d1d5db', fontSize: 14, fontWeight: '600' },
  saveButton: {
    flex: 1,
    backgroundColor: '#ff5500',
    borderRadius: 12,
    paddingVertical: 12,
    alignItems: 'center',
  },
  saveText: { color: '#ffffff', fontSize: 14, fontWeight: '700' },
  errorText: { color: '#fca5a5', fontSize: 13 },
  emptyText: { color: '#8e929a', fontSize: 13, textAlign: 'center', marginTop: 12 },
  boxCard: {
    backgroundColor: '#12141a',
    borderWidth: 1,
    borderColor: '#1d212b',
    borderRadius: 16,
    padding: 16,
    gap: 10,
  },
  boxHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  boxName: { color: '#ffffff', fontSize: 15, fontWeight: '700', flex: 1 },
  boxPercent: { color: '#ff5500', fontSize: 14, fontWeight: '700' },
  progressTrack: { height: 6, borderRadius: 3, backgroundColor: '#1d212b', overflow: 'hidden' },
  progressFill: { height: 6, backgroundColor: '#ff5500' },
  boxAmounts: { color: '#d1d5db', fontSize: 12 },
  boxActions: { flexDirection: 'row', justifyContent: 'space-between' },
  editText: { color: '#ff5500', fontSize: 12, fontWeight: '600' },
  deleteText: { color: '#f87171', fontSize: 12, fontWeight: '600' },
});
